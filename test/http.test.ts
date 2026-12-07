import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { makeTenant, mock, resetDb, T, tomorrow } from './helpers.js';
import { createApp } from '../src/app.js';
import { createOwner, resetLockouts } from '../src/auth/owners.js';
import { get } from '../src/db/index.js';
import { createHold, getBooking, requestPayment, submitPayment } from '../src/services/bookings.js';
import { upsertCustomer } from '../src/services/customers.js';
import { paymentPageUrl } from '../src/services/payments.js';
import { addDays, today } from '../src/utils/time.js';

let server: Server;
let base = '';

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const json = { 'Content-Type': 'application/json' };
const sign = (body: string, secret: string) => crypto.createHmac('sha256', secret).update(body).digest('hex');

/** A signed-in owner app session. */
async function login(username: string, password = 'Secret1234') {
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ username, password }) });
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const { csrf } = (await res.json()) as { csrf: string };
  const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
    const r = await fetch(`${base}/api${path}`, {
      method,
      headers: { cookie, 'x-csrf-token': csrf, ...(body ? json : {}), ...extra },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
    return { status: r.status, data: data as Record<string, any> };
  };
  return { cookie, csrf, call };
}

function setup() {
  const a = makeTenant('Alpha Arena', {}, 'PNID-ALPHA');
  const b = makeTenant('Beta Box', {}, 'PNID-BETA');
  createOwner(a, 'alpha', 'Secret1234', 'Alpha Owner');
  createOwner(b, 'beta', 'Secret1234', 'Beta Owner');
  return { a, b };
}

function waPayload(phoneNumberId: string, from: string, id: string, body: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: phoneNumberId },
              contacts: [{ wa_id: from, profile: { name: 'Asha' } }],
              messages: [{ from, id, timestamp: '1700000000', type: 'text', text: { body } }],
            },
          },
        ],
      },
    ],
  });
}

const settle = () => new Promise((r) => setTimeout(r, 150));

describe('WhatsApp webhook', () => {
  beforeEach(resetDb);

  it('answers the Meta verification handshake only with the right token', async () => {
    const ok = await fetch(`${base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
    assert.equal(await ok.text(), '12345');
    assert.equal((await fetch(`${base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status, 403);
  });

  it('rejects unsigned payloads and routes signed ones to the right business', async () => {
    const { a, b } = setup();
    const payload = waPayload('PNID-BETA', '919700000001', 'wamid.1', 'hi');
    const unsigned = await fetch(`${base}/webhooks/whatsapp`, { method: 'POST', headers: json, body: payload });
    assert.equal(unsigned.status, 401);
    const forged = await fetch(`${base}/webhooks/whatsapp`, { method: 'POST', headers: { ...json, 'x-hub-signature-256': 'sha256=' + sign(payload, 'wrong') }, body: payload });
    assert.equal(forged.status, 401);
    const signed = await fetch(`${base}/webhooks/whatsapp`, { method: 'POST', headers: { ...json, 'x-hub-signature-256': 'sha256=' + sign(payload, 'wa-app-secret') }, body: payload });
    assert.equal(signed.status, 200);
    await settle();
    T(b, () => assert.match(JSON.stringify(mock().messagesFor('919700000001')), /Welcome to \*Beta Box\*/));
    T(a, () => assert.equal(mock().messagesFor('919700000001').length, 0));
    // a retried delivery of the same message is ignored
    await fetch(`${base}/webhooks/whatsapp`, { method: 'POST', headers: { ...json, 'x-hub-signature-256': 'sha256=' + sign(payload, 'wa-app-secret') }, body: payload });
    await settle();
    T(b, () => assert.equal(mock().messagesFor('919700000001').length, 1));
    // messages to a number no business owns are dropped
    const stray = waPayload('PNID-UNKNOWN', '919700000002', 'wamid.2', 'hi');
    await fetch(`${base}/webhooks/whatsapp`, { method: 'POST', headers: { ...json, 'x-hub-signature-256': 'sha256=' + sign(stray, 'wa-app-secret') }, body: stray });
    await settle();
    assert.equal(get<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE phone = '919700000002'")!.n, 0);
  });
});

describe('owner authentication and API protection', () => {
  beforeEach(resetDb);

  it('rejects unauthenticated, forged and cross-site requests', async () => {
    setup();
    for (const path of ['/home', '/bookings', '/slots', '/payments', '/settings', '/me']) {
      assert.equal((await fetch(`${base}/api${path}`)).status, 401, path);
    }
    assert.equal((await fetch(`${base}/api/home`, { headers: { authorization: 'Bearer forged-token' } })).status, 401);
    const { cookie } = await login('alpha');
    const noCsrf = await fetch(`${base}/api/slots/block`, { method: 'POST', headers: { ...json, cookie }, body: JSON.stringify({ date: tomorrow(), starts: [600] }) });
    assert.equal(noCsrf.status, 403);
  });

  it('locks out repeated wrong passwords and supports Bearer tokens for native apps', async () => {
    setup();
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ username: 'alpha', password: 'wrong-pass-1' }) });
      assert.equal(r.status, 401);
    }
    const locked = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ username: 'alpha', password: 'Secret1234' }) });
    assert.match(((await locked.json()) as { error: string }).error, /Too many/);
    resetLockouts(); // the lockout also covers the IP; clear it to test another account
    const ok = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ username: 'beta', password: 'Secret1234', wantToken: true }) });
    const { token } = (await ok.json()) as { token: string };
    const me = await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(((await me.json()) as { tenant: { name: string } }).tenant.name, 'Beta Box');
  });

  it('changes the password, signs out other devices and logs out', async () => {
    setup();
    const phone = await login('alpha');
    const laptop = await login('alpha');
    const weak = await phone.call('POST', '/auth/password', { current: 'Secret1234', next: 'short' });
    assert.equal(weak.status, 400);
    const ok = await phone.call('POST', '/auth/password', { current: 'Secret1234', next: 'NewSecret5678' });
    assert.equal(ok.status, 200);
    assert.equal((await laptop.call('GET', '/me')).status, 401, 'other device signed out');
    assert.equal((await phone.call('GET', '/me')).status, 200, 'this device stays signed in');
    await phone.call('POST', '/auth/logout');
    assert.equal((await phone.call('GET', '/me')).status, 401);
  });
});

describe('owner app API', () => {
  beforeEach(resetDb);

  it('manual booking, slots, blocking, payments and dashboard stay in sync', async () => {
    const { a } = setup();
    const { call } = await login('alpha');
    const d = tomorrow();

    const created = await call('POST', '/bookings', { date: d, start: 1140, slots: 1, name: 'Rahul', phone: '98111 22233', paid: 300, method: 'cash' }, { 'idempotency-key': 'manual-key-0001' });
    assert.equal(created.status, 201);
    const bk = created.data.booking;
    assert.equal(bk.status, 'confirmed');
    assert.equal(bk.paid, 300);
    assert.equal(bk.balance, 900);
    assert.equal(bk.phone, '919811122233');

    const clash = await call('POST', '/bookings', { date: d, start: 1140, slots: 1, name: 'X', phone: '9811122299' });
    assert.equal(clash.status, 409);

    const slots = await call('GET', `/slots?date=${d}`);
    const s1140 = slots.data.slots.find((s: { start: number }) => s.start === 1140);
    assert.equal(s1140.state, 'confirmed');
    assert.equal(s1140.customerName, 'Rahul');

    const blocked = await call('POST', '/slots/block', { date: d, starts: [600, 660], reason: 'Maintenance' });
    assert.equal(blocked.status, 200);
    T(a, () => {
      const c = upsertCustomer('919700000001', 'Asha');
      assert.throws(() => createHold({ customerId: c.id, date: d, start: 600, slots: 1, name: 'Asha', phone: c.phone }), /blocked/);
    });
    assert.equal((await call('DELETE', `/slots/block/${blocked.data.ids[0]}`)).status, 200);

    // balance collection, with a retried request recorded once
    const pay = () => call('POST', `/bookings/${bk.id}/payments`, { amount: 900, method: 'upi', reference: 'UTR777' }, { 'idempotency-key': 'balance-key-0001' });
    assert.equal((await pay()).data.booking.paymentStatus, 'paid');
    assert.equal((await pay()).data.duplicate, true);
    assert.equal((await call('POST', `/bookings/${bk.id}/payments`, { amount: 1, method: 'cash' })).status, 400);

    // a WhatsApp customer submits a payment → owner verifies in the app
    const waBooking = T(a, () => {
      const c = upsertCustomer('919700000001', 'Asha');
      const h = createHold({ customerId: c.id, date: d, start: 1260, slots: 1, name: 'Asha', phone: c.phone });
      requestPayment(h.id);
      submitPayment(h.id, { reference: '412345678901' });
      return h;
    });
    const home = await call('GET', '/home');
    assert.equal(home.data.pendingPayments, 1);
    assert.equal(home.data.todayCollections, 1200);
    const payments = await call('GET', '/payments');
    assert.equal(payments.data.pending.length, 1);
    assert.equal(payments.data.overview.pendingAdvances.amount, 300);
    const verified = await call('POST', `/payments/${payments.data.pending[0].id}/verify`);
    assert.equal(verified.data.booking.status, 'confirmed');
    T(a, () => assert.match(JSON.stringify(mock().messagesFor('919700000001')), /Booking Confirmed/));
    assert.equal((await call('GET', '/home')).data.pendingPayments, 0);
    assert.equal(T(a, () => getBooking(waBooking.id)!.status), 'confirmed');

    const detail = await call('GET', `/bookings/${bk.id}`);
    assert.ok(detail.data.activity.some((x: { action: string }) => x.action === 'payment_verified'));
    assert.equal(detail.data.can.complete, true);

    const list = await call('GET', `/bookings?status=confirmed&q=rahul`);
    assert.equal(list.data.bookings.length, 1);
    const byPhone = await call('GET', `/bookings?q=22233`);
    assert.equal(byPhone.data.bookings[0].code, bk.code);

    const cancelled = await call('POST', `/bookings/${waBooking.id}/cancel`, { reason: 'Rain' });
    assert.equal(cancelled.data.booking.status, 'cancelled');
    assert.equal(cancelled.data.booking.refundDue, 300);
    T(a, () => assert.match(JSON.stringify(mock().messagesFor('919700000001')), /cancelled by Alpha Arena[\s\S]*Rain/));
    const refund = await call('POST', `/bookings/${waBooking.id}/refund`, { amount: 300, reference: 'UTR-R1' });
    assert.equal(refund.data.booking.paymentStatus, 'refunded');

    const moved = await call('POST', `/bookings/${bk.id}/reschedule`, { date: addDays(today(), 3), start: 1200 });
    assert.equal(moved.data.booking.start, 1200);
  });

  it('validates settings and applies them to WhatsApp immediately', async () => {
    const { a } = setup();
    const { call } = await login('alpha');
    assert.equal((await call('PUT', '/settings', { upi_id: 'not a upi' })).status, 400);
    assert.equal((await call('PUT', '/settings', { slot_minutes: 45 })).status, 400);
    assert.equal((await call('PUT', '/settings', { maps_link: 'javascript:alert(1)' })).status, 400);
    const ok = await call('PUT', '/settings', { turf_name: 'Alpha Sports Hub', open_time: 360, close_time: 60, advance_amount: 500 });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.settings.close_time, '1500', 'closing at 1 AM is stored as after midnight');
    T(a, async () => {
      const c = upsertCustomer('919700000009', 'Z');
      const h = createHold({ customerId: c.id, date: tomorrow(), start: 1440, slots: 1, name: 'Z', phone: c.phone });
      assert.equal(h.advance_amount, 500);
    });
  });

  it("never lets one business read or change another's data", async () => {
    const { b } = setup();
    const alpha = await login('alpha');
    const betaBooking = T(b, () => {
      const c = upsertCustomer('919700000001', 'Asha');
      const h = createHold({ customerId: c.id, date: tomorrow(), start: 1140, slots: 1, name: 'Asha', phone: c.phone });
      requestPayment(h.id);
      return submitPayment(h.id, { reference: '412345678901' });
    });
    assert.equal((await alpha.call('GET', `/bookings/${betaBooking.booking.id}`)).status, 404);
    assert.equal((await alpha.call('POST', `/bookings/${betaBooking.booking.id}/cancel`, {})).status, 404);
    assert.equal((await alpha.call('POST', `/payments/${betaBooking.payment.id}/verify`)).status, 404);
    assert.equal((await alpha.call('GET', `/payments/${betaBooking.payment.id}/proof`)).status, 404);
    assert.equal((await alpha.call('GET', '/bookings?q=Asha')).data.bookings.length, 0);
    assert.equal((await alpha.call('GET', '/payments')).data.pending.length, 0);
    const slot = (await alpha.call('GET', `/slots?date=${tomorrow()}`)).data.slots.find((s: { start: number }) => s.start === 1140);
    assert.equal(slot.state, 'available');
    assert.equal(T(b, () => getBooking(betaBooking.booking.id)!.status), 'pending_verification');
  });

  it('drives the WhatsApp simulator through the real bot pipeline', async () => {
    setup();
    const { call } = await login('alpha');
    await call('POST', '/sim/send', { phone: '9700000001', name: 'Asha', text: 'hi' });
    const msgs = await call('GET', '/sim/messages?phone=9700000001');
    assert.equal(msgs.data.messages.length, 2);
    assert.match(JSON.stringify(msgs.data.messages[1]), /Welcome to \*Alpha Arena\*/);
    const png = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
    assert.equal((await call('POST', '/sim/media', { phone: '9700000001', image: png })).status, 200);
    assert.equal((await call('POST', '/sim/reset', { phone: '9700000001' })).status, 200);
    assert.equal((await call('GET', '/sim/messages?phone=9700000001')).data.messages.length, 0);
  });
});

describe('customer payment page and gateway webhook', () => {
  beforeEach(resetDb);

  it('serves the signed UPI page and refuses tampered links', async () => {
    const { a } = setup();
    const { url, code } = T(a, () => {
      const c = upsertCustomer('919700000001', 'Asha');
      const h = createHold({ customerId: c.id, date: tomorrow(), start: 1140, slots: 1, name: 'Asha', phone: c.phone });
      requestPayment(h.id);
      return { url: paymentPageUrl(h.code).replace('https://turf.example.test', base), code: h.code };
    });
    const page = await (await fetch(url)).text();
    assert.match(page, /upi:\/\/pay\?pa=playzone%40okaxis/);
    assert.match(page, /₹300/);
    assert.equal((await fetch(url.replace(/t=\w+/, 't=bad'))).status, 404);
    assert.equal((await fetch(url.replace(code, 'AA9999'))).status, 404);
  });

  it('confirms a booking from a verified gateway webhook exactly once', async () => {
    const { a } = setup();
    const id = T(a, () => {
      const c = upsertCustomer('919700000001', 'Asha');
      const h = createHold({ customerId: c.id, date: tomorrow(), start: 1140, slots: 1, name: 'Asha', phone: c.phone });
      requestPayment(h.id);
      return h;
    });
    const body = JSON.stringify({
      event: 'payment_link.paid',
      payload: { payment_link: { entity: { notes: { booking_code: id.code, tenant_id: String(a) } } }, payment: { entity: { id: 'pay_ABC', amount: 30000, method: 'upi' } } },
    });
    const headers = { ...json, 'x-razorpay-signature': sign(body, 'rzp-secret') };
    assert.equal((await fetch(`${base}/webhooks/razorpay`, { method: 'POST', headers: { ...json, 'x-razorpay-signature': 'bad' }, body })).status, 401);
    await fetch(`${base}/webhooks/razorpay`, { method: 'POST', headers, body });
    await fetch(`${base}/webhooks/razorpay`, { method: 'POST', headers, body });
    await settle();
    T(a, () => {
      const b = getBooking(id.id)!;
      assert.equal(b.status, 'confirmed');
      assert.equal(b.amount_paid, 300);
    });
  });

  it('serves the owner app shell with a strict content security policy', async () => {
    const res = await fetch(`${base}/app/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-security-policy') ?? '', /script-src 'self'/);
    assert.equal((await fetch(`${base}/admin`, { redirect: 'manual' })).headers.get('location'), '/app/');
  });
});
