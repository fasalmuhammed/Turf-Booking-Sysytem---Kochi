// End-to-end demo scenario (simulator mode). Start the backend with `npm run demo` first, then: npm run e2e [-- http://localhost:3000]
// customer books on "WhatsApp" (simulator API, no login), pays with a demo UPI payment,
// owner verifies via the REST API with a JWT, a Socket.IO client watches live events.
import { createRequire } from 'node:module';
const { io } = createRequire(new URL('../backend/package.json', import.meta.url))('socket.io-client');
const B = process.argv[2] ?? 'http://localhost:3000';
const sim = async (path, body) => (await fetch(`${B}/api/simulator${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
const login = await (await fetch(`${B}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'demo', password: 'Demo12345' }) })).json();
const api = async (path, body) => (await fetch(`${B}/api${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${login.token}` }, body: body ? JSON.stringify(body) : undefined })).json();
const events = [];
const socket = io(B, { auth: { token: login.token }, transports: ['websocket'] });
socket.onAny((n) => events.push(n));
await new Promise((r) => socket.once('ready', r));
const step = (n, t) => console.log(`${String(n).padStart(2)}. ${t}`);

const phone = '9876543210';
await sim('/reset', { phone });
const last = async () => { const m = (await sim(`/messages?phone=${phone}`)).messages.filter((x) => x.dir === 'out'); return m[m.length - 1].msg; };
const say = (text, replyId = '') => sim('/send', { phone, name: 'Rahul Sharma', text, replyId });
const opts = (m) => (m.kind === 'buttons' ? m.buttons : m.kind === 'list' ? m.sections.flatMap((s) => s.rows) : []);
const head = (m) => (m.body ?? m.text ?? m.fallbackText ?? '').split('\n')[0];

await say('hi'); let m = await last(); step(1, `Customer: "hi" → bot: ${head(m)} [${opts(m).map((o) => o.title).join(' / ')}]`);
await say('Book', opts(m).find((o) => /Book/.test(o.title)).id); m = await last(); step(2, `Customer taps Book → ${head(m)}`);
await say('Tomorrow', opts(m).find((o) => /Tomorrow/.test(o.title))?.id ?? opts(m)[1].id); m = await last(); step(3, `Picks Tomorrow → ${head(m)}`);
while (opts(m).some((o) => o.id.startsWith('sp:'))) { const o = opts(m).find((x) => /Evening/i.test(x.title)) ?? opts(m)[0]; await say(o.title, o.id); m = await last(); }
const slot = opts(m).find((o) => o.id.startsWith('s:')); await say(slot.title, slot.id); m = await last(); step(4, `Picks slot ${slot.title} → ${head(m)}`);
if (!opts(m).length) { await say('Rahul Sharma'); m = await last(); }
const pay = opts(m).find((o) => o.id.startsWith('pay:')); await say(pay.title, pay.id); m = await last(); step(5, `Summary confirmed → ${head(m)} (${m.kind})`);
const dash1 = await api('/dashboard');
step(6, `Owner app (live) sees the held booking; events so far: ${[...new Set(events)].join(', ')}`);
const paid = await sim('/pay', { phone, name: 'Rahul Sharma' }); m = await last();
step(7, `Customer pays (demo UPI ref ${paid.reference}, recorded=${paid.recorded}) → bot: ${head(m)}`);
await new Promise((r) => setTimeout(r, 300));
const p = await api('/payments'); const pend = p.pending.find((x) => x.reference === paid.reference);
step(8, `Owner sees payment to verify: ${pend.code} ₹${pend.amount} simulated=${pend.simulated}; pending badge=${(await api('/dashboard')).pendingPayments} (before: ${dash1.pendingPayments})`);
const v = await api(`/payments/${pend.id}/verify`, {}); step(9, `Owner verifies → booking ${v.booking.code} is ${v.booking.status}`);
m = await last(); step(10, `Customer gets: ${head(m)}`);
const again = await api(`/payments/${pend.id}/verify`, {}); step(11, `Second verify is safe: duplicate=${again.duplicate}; slot now ${(await api(`/slots?date=${v.booking.date}`)).slots.find((s) => s.bookingId === v.booking.id)?.state}`);
await new Promise((r) => setTimeout(r, 300));
console.log('live events received:', [...new Set(events)].join(', '));
console.log('notifications:', (await api('/notifications')).notifications.slice(0, 3).map((n) => n.title).join(' | '));
socket.close();
