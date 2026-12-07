import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import http, { type Server } from 'node:http';
import jwt from 'jsonwebtoken';
import { io as connectSocket, type Socket } from 'socket.io-client';
import { makeTenant, mock, resetDb, T, tomorrow } from './helpers.js';
import { createApp } from '../src/app.js';
import { attachSockets } from '../src/sockets/index.js';
import { createOwner, resetLockouts } from '../src/services/auth.service.js';
import { get, run } from '../src/database/index.js';
import { createHold, getBooking, requestPayment, submitPayment } from '../src/services/booking/bookings.js';
import { upsertCustomer } from '../src/services/booking/customers.js';
import { paymentPageUrl } from '../src/services/payment/payments.js';
import { addDays, today } from '../src/utils/time.js';

let server: Server;
let sockets: ReturnType<typeof attachSockets>;
let base = '';

before(async () => {
  server = http.createServer(createApp());
  sockets = attachSockets(server);
  server.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await sockets.close();
  server.closeAllConnections();
  server.close();
});

const json = { 'Content-Type': 'application/json' };
const sign = (body: string, secret: string) => crypto.createHmac('sha256', secret).update(body).digest('hex');

async function request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(`${base}/api${path}`, { method, headers: { ...(body ? json : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  return { status: r.status, data: data as Record<string, any> };
}

/** A signed-in owner app session (JWT Bearer token, as the Expo app uses). */
async function login(username: string, password = 'Secret1234') {
  const res = await request('POST', '/auth/login', { username, password });
  assert.equal(res.status, 200);
  const token = res.data.token as string;
  const call = (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) =>
    request(method, path, body, { authorization: `Bearer ${token}`, ...extra });
  return { token, call, profile: res.data };
}

/** Connects like the owner app's Socket.IO client and records every named event. */
async function liveClient(token: string) {
  const events: string[] = [];
  const socket: Socket = connectSocket(base, { auth: { token }, transports: ['websocket'], reconnection: false });
  socket.onAny((name: string) => events.push(name));
  await new Promise<void>((resolve, reject) => {
    socket.once('ready', () => resolve());
    socket.once('connect_error', reject);
  });
  return { socket, events };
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
    const ok = await fetch(`${base}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
    assert.equal(await ok.text(), '12345');
    assert.equal((await fetch(`${base}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status, 403);
  });

  it('rejects unsigned payloads and routes signed ones to the right business', async () => {
    const { a, b } = setup();
    const payload = waPayload('PNID-BETA', '919700000001', 'wamid.1', 'hi');
    const unsigned = await fetch(`${base}/webhook/whatsapp`, { method: 'POST', headers: json, body: payload });
    assert.equal(unsigned.status, 401);
    const forged = await fetch(`${base}/webhook/whatsapp`, { method: 'POST', headers: { ...json, 'x-hub-signature-256': 'sha256=' + sign(payload, 'wrong') }, body: payload });
    assert.equal(forged.status, 401);
    const signed = await fetch(`${base}/webhook/whatsapp`, { method: 'POST', headers: { ...json, 'x-hub-signature-256': 'sha256=' + sign(payload, 'wa-app-secret') }, body: payload });
    assert.equal(signed.status, 200);
    await settle();
    T(b, () => assert.match(JSON.stringify(mock().messagesFor('919700000001')), /Welcome to \*Beta Box\*/));
    T(a, () => assert.equal(mock().messagesFor('919700000001').length, 0));
    // a retried delivery of the same message is ignored
    await fetch(`${base}/webhook/whatsapp`, { method: 'POST', headers: { ...json, 'x-hub-signature-256': 'sha256=' + sign(payload, 'wa-app-secret') }, body: payload });
    await settle();
    T(b, () => assert.equal(mock().messagesFor('919700000001').length, 1));
    // messages to a number no business owns are dropped
    const stray = waPayload('PNID-UNKNOWN', '919700000002', 'wamid.2', 'hi');
    await fetch(`${base}/webhook/whatsapp`, { method: 'POST', headers: { ...json, 'x-hub-signature-256': 'sha256=' + sign(stray, 'wa-app-secret') }, body: stray });
    await settle();
    assert.equal(get<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE phone = '919700000002'")!.n, 0);
  });
});

describe('owner authentication and API protection', () => {
  beforeEach(resetDb);

  it('rejects missing, forged, expired and revoked tokens', async () => {
    setup();
    for (const path of ['/dashboard', '/bookings', '/slots', '/payments', '/settings', '/notifications', '/me']) {
      assert.equal((await fetch(`${base}/api${path}`)).status, 401, path);
    }
    const bearer = (t: string) => ({ headers: { authorization: `Bearer ${t}` } });
    assert.equal((await fetch(`${base}/api/dashboard`, bearer('forged-token'))).status, 401);
    const { token } = await login('alpha');
    const claims = jwt.decode(token) as Record<string, unknown>;
    assert.equal(claims.iss, 'claudex');
    assert.equal(typeof claims.exp, 'number');
    // same claims signed with another secret, and an expired token, are both refused
    const forged = jwt.sign({ tid: claims.tid, sid: claims.sid }, 'not-the-server-secret', { subject: String(claims.sub), issuer: 'claudex' });
    assert.equal((await fetch(`${base}/api/me`, bearer(forged))).status, 401);
    const expired = jwt.sign({ tid: claims.tid, sid: claims.sid, exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_SECRET!, { subject: String(claims.sub), issuer: 'claudex' });
    assert.equal((await fetch(`${base}/api/me`, bearer(expired))).status, 401);
    assert.equal((await fetch(`${base}/api/me`, bearer(token))).status, 200);
    // passwords are stored with bcrypt
    assert.match(get<{ password_hash: string }>("SELECT password_hash FROM owners WHERE username = 'alpha'")!.password_hash, /^\$2[aby]\$/);
  });

  it('locks out repeated wrong passwords and returns the profile with the token', async () => {
    setup();
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ username: 'alpha', password: 'wrong-pass-1' }) });
      assert.equal(r.status, 401);
    }
    const locked = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ username: 'alpha', password: 'Secret1234' }) });
    assert.match(((await locked.json()) as { error: string }).error, /Too many/);
    resetLockouts(); // the lockout also covers the IP; clear it to test another account
    const beta = await login('beta');
    assert.equal(beta.profile.tenant.name, 'Beta Box');
    assert.equal(beta.profile.whatsappMode, 'simulator');
    assert.equal((await beta.call('GET', '/me')).data.tenant.name, 'Beta Box');
  });

  it('accepts passwords hashed by earlier versions (scrypt) and upgrades them to bcrypt', async () => {
    const { a } = setup();
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync('Legacy1234', salt, 64, { N: 16384, r: 8, p: 1 });
    const legacy = ['scrypt', 16384, 8, 1, salt.toString('base64'), hash.toString('base64')].join('$');
    run("INSERT INTO owners (tenant_id, username, name, password_hash, created_at) VALUES (?, 'old', 'Old', ?, ?)", a, legacy, Date.now());
    assert.equal((await request('POST', '/auth/login', { username: 'old', password: 'wrong-pass-9' })).status, 401);
    assert.equal((await request('POST', '/auth/login', { username: 'old', password: 'Legacy1234' })).status, 200);
    assert.match(get<{ password_hash: string }>("SELECT password_hash FROM owners WHERE username = 'old'")!.password_hash, /^\$2[aby]\$/);
    assert.equal((await request('POST', '/auth/login', { username: 'old', password: 'Legacy1234' })).status, 200);
  });

  it('reports health without authentication', async () => {
    const health = (await (await fetch(`${base}/health`)).json()) as Record<string, unknown>;
    assert.equal(health.ok, true);
    assert.equal(health.database, 'ok');
    assert.equal(health.whatsappMode, 'simulator');
    assert.equal(health.timeZone, 'Asia/Kolkata');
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
    const home = await call('GET', '/dashboard');
    assert.equal(home.data.pendingPayments, 1);
    assert.equal(home.data.todayCollections, 1200);
    const payments = await call('GET', '/payments');
    assert.equal(payments.data.pending.length, 1);
    assert.equal(payments.data.overview.pendingAdvances.amount, 300);
    const verified = await call('POST', `/payments/${payments.data.pending[0].id}/verify`);
    assert.equal(verified.data.booking.status, 'confirmed');
    T(a, () => assert.match(JSON.stringify(mock().messagesFor('919700000001')), /Booking Confirmed/));
    assert.equal((await call('GET', '/dashboard')).data.pendingPayments, 0);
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

  it('drives the WhatsApp simulator through the real bot pipeline (no login needed in development)', async () => {
    setup();
    const call = request;
    assert.equal((await call('GET', '/simulator')).data.business, 'Alpha Arena');
    await call('POST', '/simulator/send', { phone: '9700000001', name: 'Asha', text: 'hi' });
    const msgs = await call('GET', '/simulator/messages?phone=9700000001');
    assert.equal(msgs.data.messages.length, 2);
    assert.match(JSON.stringify(msgs.data.messages[1]), /Welcome to \*Alpha Arena\*/);
    assert.match(JSON.stringify((await call('GET', '/simulator/messages?phone=9700000001&tenant=beta-box')).data), /"messages":\[\]/);
    assert.equal((await call('POST', '/simulator/send', { phone: '12', text: 'hi' })).status, 400);
    const png = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
    assert.equal((await call('POST', '/simulator/media', { phone: '9700000001', image: png })).status, 200);
    assert.equal((await call('POST', '/simulator/reset', { phone: '9700000001' })).status, 200);
    assert.equal((await call('GET', '/simulator/messages?phone=9700000001')).data.messages.length, 0);
  });

  it('marks simulator payments as demo payments the owner still has to verify', async () => {
    const { a } = setup();
    const { call } = await login('alpha');
    T(a, () => {
      const c = upsertCustomer('919700000001', 'Asha');
      requestPayment(createHold({ customerId: c.id, date: tomorrow(), start: 1140, slots: 1, name: 'Asha', phone: c.phone }).id);
    });
    const paid = await request('POST', '/simulator/pay', { phone: '9700000001', name: 'Asha' });
    assert.equal(paid.data.recorded, true);
    const pending = (await call('GET', '/payments')).data.pending;
    assert.equal(pending.length, 1);
    assert.equal(pending[0].simulated, true);
    assert.equal(pending[0].reference, paid.data.reference);
    assert.equal(pending[0].media_file, undefined, 'internal file names are not exposed');
    assert.equal((await call('POST', `/payments/${pending[0].id}/verify`)).data.booking.status, 'confirmed');
  });

  it('registers Expo push tokens and validates them', async () => {
    setup();
    const { call } = await login('alpha');
    assert.equal((await call('POST', '/push-tokens', { token: 'not-a-token' })).status, 400);
    assert.equal((await call('POST', '/push-tokens', { token: 'ExponentPushToken[abc123XYZ]', platform: 'android' })).status, 200);
    assert.equal((await call('POST', '/push-tokens', { token: 'ExponentPushToken[abc123XYZ]', platform: 'android' })).status, 200);
    assert.equal(get<{ n: number }>('SELECT COUNT(*) AS n FROM push_tokens')!.n, 1);
    assert.equal((await call('DELETE', '/push-tokens', { token: 'ExponentPushToken[abc123XYZ]' })).status, 200);
    assert.equal(get<{ n: number }>('SELECT COUNT(*) AS n FROM push_tokens')!.n, 0);
  });
});

describe('real-time updates (Socket.IO)', () => {
  beforeEach(resetDb);

  it('refuses connections without a valid token', async () => {
    setup();
    for (const auth of [{}, { token: 'forged' }]) {
      const socket = connectSocket(base, { auth, transports: ['websocket'], reconnection: false });
      const err = await new Promise<Error>((resolve) => socket.once('connect_error', resolve));
      assert.match(err.message, /unauthorized/);
      socket.close();
    }
  });

  it("pushes named events to the owner's business only", async () => {
    const { b } = setup();
    const alpha = await login('alpha');
    const beta = await login('beta');
    const liveA = await liveClient(alpha.token);
    const liveB = await liveClient(beta.token);
    try {
      // a WhatsApp customer of Beta books and pays
      T(b, () => {
        const c = upsertCustomer('919700000001', 'Asha');
        const h = createHold({ customerId: c.id, date: tomorrow(), start: 1140, slots: 1, name: 'Asha', phone: c.phone });
        requestPayment(h.id);
        submitPayment(h.id, { reference: '412345678901' });
      });
      const pending = (await beta.call('GET', '/payments')).data.pending;
      await beta.call('POST', `/payments/${pending[0].id}/verify`);
      await beta.call('POST', '/slots/block', { date: tomorrow(), starts: [600], reason: 'Repairs' });
      await settle();
      for (const name of ['booking:created', 'payment:submitted', 'payment:verified', 'booking:confirmed', 'booking:updated', 'slot:updated', 'dashboard:updated', 'notification:new']) {
        assert.ok(liveB.events.includes(name), `beta received ${name} (got ${liveB.events.join(', ')})`);
      }
      assert.deepEqual(liveA.events.filter((e) => e !== 'ready'), [], 'alpha received nothing from beta');

      // a manual booking in Alpha reaches Alpha
      await alpha.call('POST', '/bookings', { date: tomorrow(), start: 1200, slots: 1, name: 'Rahul', phone: '9811122233' });
      await settle();
      assert.ok(liveA.events.includes('booking:created'));
      assert.ok(liveA.events.includes('dashboard:updated'));
    } finally {
      liveA.socket.close();
      liveB.socket.close();
    }
  });

  it('reconnects after the connection drops', async () => {
    setup();
    const alpha = await login('alpha');
    const socket = connectSocket(base, { auth: { token: alpha.token }, transports: ['websocket'], reconnectionDelay: 50, reconnectionDelayMax: 100 });
    await new Promise((r) => socket.once('ready', r));
    const again = new Promise((r) => socket.io.once('reconnect', r));
    for (const s of sockets.io.sockets.sockets.values()) s.conn.close(); // simulate a network drop (not a server-side kick)
    await again;
    await new Promise((r) => socket.once('ready', r));
    const events: string[] = [];
    socket.onAny((n: string) => events.push(n));
    await alpha.call('POST', '/slots/block', { date: tomorrow(), starts: [600] });
    await settle();
    assert.ok(events.includes('slot:updated'));
    socket.close();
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

  it('serves the WhatsApp simulator page with a strict content security policy', async () => {
    const res = await fetch(`${base}/simulator/`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /WhatsApp simulator/);
    assert.match(res.headers.get('content-security-policy') ?? '', /script-src 'self'/);
    const index = (await (await fetch(`${base}/`)).json()) as Record<string, string>;
    assert.equal(index.webhook, '/webhook/whatsapp');
    assert.equal((await fetch(`${base}/api/nope`)).status, 401, 'unknown API paths stay behind login');
  });
});
