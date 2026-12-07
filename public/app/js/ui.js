// Small DOM toolkit: element builder, icons, formatting, sheets and toasts.
// Everything builds real DOM nodes (no innerHTML with data), so customer
// names and messages can never inject markup.

export function h(tag, attrs, ...children) {
  const el = document.createElementNS(tag === 'svg' || tag === 'path' || tag === 'circle' || tag === 'rect' || tag === 'line' || tag === 'polyline' ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xhtml', tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.setAttribute('class', Array.isArray(v) ? v.filter(Boolean).join(' ') : v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value' && 'value' in el) el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'required' || k === 'hidden') el[k] = Boolean(v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/* ---------------------------------------------------------------- icons */
// 24×24 line icons drawn for Cloudex, one stroke weight throughout.

const PATHS = {
  home: 'M3.5 10.5 12 4l8.5 6.5M5.5 9v10.5h5v-6h3v6h5V9',
  list: 'M8.5 6.5h12M8.5 12h12M8.5 17.5h12M4 6.5h.01M4 12h.01M4 17.5h.01',
  grid: 'M4 4.5h6.5V11H4zM13.5 4.5H20V11h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
  wallet: 'M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5V17a2.5 2.5 0 0 0 2.5 2.5H20V8H6.5A2.5 2.5 0 0 1 4 7.5ZM16 14h.01',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.5 7.5 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 2.6-1.5l2.4 1 2-3.4Z',
  bell: 'M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 2h-15ZM10 20.5a2.2 2.2 0 0 0 4 0',
  plus: 'M12 5v14M5 12h14',
  back: 'M15 5l-7 7 7 7',
  chev: 'M9 5l7 7-7 7',
  left: 'M14.5 6l-6 6 6 6',
  right: 'M9.5 6l6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM20 20l-4.8-4.8',
  calendar: 'M4.5 7a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2ZM4.5 10h15M8.5 3v4M15.5 3v4',
  clock: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM12 7.5V12l3 2',
  rupee: 'M7 5h10M7 9h10M7 5h3.5a4 4 0 0 1 0 8H7l7.5 6.5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  checkCircle: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM8.5 12.2l2.4 2.4 4.6-4.8',
  alert: 'M12 9v4.5M12 17h.01M10.3 4.2 3 17a2 2 0 0 0 1.7 3h14.6a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z',
  phone: 'M5 4.5h3l1.5 4-2 1.3a11 11 0 0 0 6.7 6.7l1.3-2 4 1.5v3a1.5 1.5 0 0 1-1.6 1.5A16 16 0 0 1 3.5 6.1 1.5 1.5 0 0 1 5 4.5Z',
  chat: 'M4 19.5l1.3-3.9A8 8 0 1 1 8.4 18.7Z',
  ban: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM6 6l12 12',
  lock: 'M6.5 11h11v9h-11zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  unlock: 'M6.5 11h11v9h-11zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20a7.5 7.5 0 0 1 15 0',
  store: 'M4 9.5 5.5 4.5h13L20 9.5M4 9.5h16M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M5.5 12v8h13v-8',
  ball: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM12 7.5l3.8 2.8-1.5 4.4H9.7l-1.5-4.4ZM12 3.5v4M15.8 10.3l4.4-1.3M14.3 14.7l2.6 3.7M9.7 14.7l-2.6 3.7M8.2 10.3 3.8 9',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM14 19.5h.01M19.5 14h.01M7 7h.01M17 7h.01M7 17h.01',
  logout: 'M14.5 4.5h-8a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8M10 12h10.5M17 8.5l3.5 3.5-3.5 3.5',
  key: 'M14.5 13.5a5 5 0 1 0-4.2-2.3L4 17.5V20h2.5v-2h2v-2h2l1.8-1.8a5 5 0 0 0 2.2.3ZM16 8h.01',
  image: 'M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2ZM4.5 16l4.5-4.5 4 4 2.5-2.5 4 4M15 9.5h.01',
  edit: 'M4.5 19.5h4l10-10-4-4-10 10ZM13 7l4 4',
  refund: 'M9 14.5 4.5 10 9 5.5M4.5 10H15a4.5 4.5 0 0 1 0 9h-3',
  reschedule: 'M4.5 7a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v4M4.5 10h15M8.5 3v4M15.5 3v4M4.5 10v8a2 2 0 0 0 2 2h4M17 14.5v3l2 1.2M17.5 21.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z',
  flag: 'M5.5 20.5v-16M5.5 4.5h11l-2 4 2 4h-11',
  download: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12ZM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  eyeOff: 'M4 4l16 16M10 6a9.6 9.6 0 0 1 2-.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.5 7.6A16.6 16.6 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.4-1.1M10.2 10.2a2.5 2.5 0 0 0 3.6 3.6',
  wa: 'M4 20l1.2-3.8A8.2 8.2 0 1 1 8 19ZM9 8.5c0 3.5 2.6 6.5 6.5 6.5l.8-1.6-2-1-1 1a4 4 0 0 1-2.2-2.2l1-1-1-2Z',
  send: 'M20 4 3.5 10.5l7 2.5 2.5 7ZM20 4l-9.5 9',
  refresh: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  moon: 'M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z',
  sms: 'M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H10l-4 3.5v-3.5h.5a2 2 0 0 1-2-2Z',
  bolt: 'M13 3 5 13.5h6L10 21l8-10.5h-6Z',
  install: 'M8 3.5h8a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM12 7.5v6M9.5 11l2.5 2.5 2.5-2.5M11 17.5h2',
};

export function icon(name, cls = '') {
  const svg = h('svg', { class: `icon ${cls}`.trim(), viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(h('path', { d: PATHS[name] ?? PATHS.chev }));
  return svg;
}

export function brandMark() {
  // A "C" holding a pitch line: the Cloudex mark
  const svg = h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none', stroke: '#fff', 'stroke-width': '2.2', 'stroke-linecap': 'round' });
  svg.append(h('path', { d: 'M17.5 6.6A7.5 7.5 0 1 0 17.5 17.4' }), h('path', { d: 'M12 8.5v7', 'stroke-width': '1.8' }), h('circle', { cx: '12', cy: '12', r: '1.6', fill: '#fff', stroke: 'none' }));
  return svg;
}

/* ----------------------------------------------------------- formatting */

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
export const rupees = (n) => `₹${inr.format(Math.round(Number(n) || 0))}`;

/** Minutes after midnight (may be ≥1440 for after-midnight slots) → "7:30 PM". */
export function fmtTime(min, compact = false) {
  const m = ((Number(min) % 1440) + 1440) % 1440;
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  const ap = hh < 12 ? 'AM' : 'PM';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  if (compact && mm === 0) return `${h12} ${ap}`;
  return `${h12}:${String(mm).padStart(2, '0')} ${ap}`;
}

export function fmtRange(start, end) {
  const a = fmtTime(start, true);
  const b = fmtTime(end, true);
  const ap1 = a.slice(-2);
  const ap2 = b.slice(-2);
  return ap1 === ap2 ? `${a.slice(0, -3)}–${b}` : `${a} – ${b}`;
}

export function fmtDuration(min) {
  const hrs = min / 60;
  if (Number.isInteger(hrs)) return `${hrs} hr${hrs === 1 ? '' : 's'}`;
  return `${Math.floor(hrs) ? `${Math.floor(hrs)} hr ` : ''}${min % 60} min`;
}

/** Today's date in Asia/Kolkata as YYYY-MM-DD. */
export function todayIST(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** Minutes since midnight now, in Asia/Kolkata. */
export function nowMinutesIST() {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const get = (t) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

const asDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
};

export function dayName(iso, style = 'short') {
  return new Intl.DateTimeFormat('en-IN', { weekday: style, timeZone: 'UTC' }).format(asDate(iso));
}

export function dayNum(iso) {
  return Number(iso.slice(8, 10));
}

/** "Today", "Tomorrow", "Yesterday" or "Mon, 15 Dec". */
export function dayLabel(iso, long = false) {
  const t = todayIST();
  if (iso === t) return 'Today';
  if (iso === addDays(t, 1)) return 'Tomorrow';
  if (iso === addDays(t, -1)) return 'Yesterday';
  return new Intl.DateTimeFormat('en-IN', { weekday: long ? 'long' : 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(asDate(iso));
}

export function longDate(iso) {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(asDate(iso));
}

/** Calendar day an operating-day slot actually falls on (after-midnight slots roll over). */
export const slotDay = (date, start) => (start >= 1440 ? addDays(date, 1) : date);

export function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(ms));
}

export function stamp(ms) {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(ms));
}

export function phoneDisplay(p) {
  const s = String(p ?? '');
  if (/^91\d{10}$/.test(s)) return `+91 ${s.slice(2, 7)} ${s.slice(7)}`;
  return s ? `+${s}` : '';
}

export const initials = (name) =>
  String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?';

/* --------------------------------------------------------------- status */

const BOOKING_TONE = {
  held: 'grey',
  pending_payment: 'grey',
  pending_verification: 'amber',
  confirmed: 'green',
  completed: 'grey',
  cancelled: 'red',
  expired: 'grey',
};

const BOOKING_LABEL = {
  held: 'On hold',
  pending_payment: 'Awaiting payment',
  pending_verification: 'Verify payment',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

export function statusPill(status) {
  return h('span', { class: `pill ${BOOKING_TONE[status] ?? 'grey'}` }, BOOKING_LABEL[status] ?? status);
}

const PAY_LABEL = {
  unpaid: 'Unpaid',
  pending_verification: 'Payment to verify',
  partially_paid: 'Advance paid',
  paid: 'Fully paid',
  rejected: 'Payment rejected',
  refunded: 'Refunded',
};

const PAY_TONE = { unpaid: 'grey', pending_verification: 'amber', partially_paid: 'grey', paid: 'green', rejected: 'red', refunded: 'grey' };

export function payPill(ps) {
  return h('span', { class: `pill ${PAY_TONE[ps] ?? 'grey'}` }, PAY_LABEL[ps] ?? ps);
}

export const payLabel = (ps) => PAY_LABEL[ps] ?? ps;

export const METHOD_LABEL = { cash: 'Cash', upi: 'UPI', card: 'Card', other: 'Other', razorpay: 'Online', gateway: 'Online' };

/* --------------------------------------------------------------- toasts */

let toastHost;
export function toast(message, kind = 'ok') {
  if (!toastHost) {
    toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const t = h('div', { class: `toast ${kind}` }, icon(kind === 'err' ? 'alert' : 'checkCircle'), h('span', null, message));
  toastHost.append(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 220);
  }, kind === 'err' ? 4800 : 2800);
}

/* --------------------------------------------------------------- sheets */

/**
 * Bottom sheet built on <dialog>. `build(close)` returns the body content.
 * Resolves with whatever is passed to close().
 */
export function sheet(title, build) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'sheet', 'aria-label': title });
    let result;
    const close = (value) => {
      result = value;
      dlg.close();
    };
    const body = h('div', { class: 'sheet-body' });
    dlg.append(
      h('div', { class: 'sheet-head' }, h('h2', null, title), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => close() }, icon('close'))),
      body,
    );
    append(body, [build(close)]);
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) close();
    });
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(result);
    });
    document.body.append(dlg);
    dlg.showModal();
    const first = body.querySelector('input:not([type=hidden]):not([type=checkbox]), textarea, select');
    if (first && !matchMedia('(pointer: coarse)').matches) first.focus();
  });
}

/** Simple confirm sheet. Resolves true when confirmed. */
export function confirmSheet({ title, message, confirmLabel = 'Confirm', tone = 'primary', cancelLabel = 'Go back' }) {
  return sheet(title, (close) => [
    message ? h('p', { class: 'lead' }, message) : null,
    h(
      'div',
      { class: 'btn-row' },
      h('button', { class: 'btn secondary', type: 'button', onclick: () => close(false) }, cancelLabel),
      h('button', { class: `btn ${tone === 'danger' ? 'danger-solid' : tone === 'success' ? 'success' : ''}`, type: 'button', onclick: () => close(true) }, confirmLabel),
    ),
  ]).then(Boolean);
}

/** Full-screen image viewer for payment screenshots. */
export function viewImage(src, alt) {
  const dlg = h('dialog', { class: 'viewer', 'aria-label': alt });
  const done = () => dlg.close();
  dlg.append(h('img', { src, alt }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: done }, icon('close')));
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.tagName === 'IMG') done();
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

/* ---------------------------------------------------- busy button helper */

/** Runs `fn` with the button disabled and a spinner; shows errors as toasts. */
export async function busy(btn, fn) {
  if (btn.getAttribute('aria-busy') === 'true') return;
  const original = [...btn.childNodes];
  btn.setAttribute('aria-busy', 'true');
  btn.replaceChildren(h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, 'Please wait'));
  try {
    return await fn();
  } catch (err) {
    toast(err.message || 'Something went wrong.', 'err');
    return undefined;
  } finally {
    if (btn.isConnected) {
      btn.replaceChildren(...original);
      btn.removeAttribute('aria-busy');
    }
  }
}

/* ------------------------------------------------- skeletons and empties */

export function skeleton(kind = 'list', n = 4) {
  if (kind === 'stats') return h('div', { class: 'stat-grid' }, Array.from({ length: 4 }, () => h('div', { class: 'sk sk-card' })));
  return h('div', { class: 'stack', 'aria-busy': 'true', 'aria-label': 'Loading' }, Array.from({ length: n }, () => h('div', { class: 'sk sk-row' })));
}

export function empty(ic, title, text, action) {
  return h('div', { class: 'empty' }, h('div', { class: 'ic' }, icon(ic)), h('h3', null, title), text ? h('p', null, text) : null, action ?? null);
}

export function errorBox(err, retry) {
  return h(
    'div',
    { class: 'err-box' },
    h('div', { class: 'empty' }, h('div', { class: 'ic' }, icon('alert')), h('h3', null, "Couldn't load this"), h('p', null, err?.message || 'Check your internet connection and try again.')),
    retry ? h('button', { class: 'btn secondary', type: 'button', onclick: retry }, icon('refresh', 'sm'), 'Try again') : null,
  );
}

/** Builds <option>s for every half hour of the day. */
export function timeOptions(selected, { from = 0, to = 1410 } = {}) {
  const out = [];
  for (let m = from; m <= to; m += 30) out.push(h('option', { value: String(m), selected: m === selected }, fmtTime(m)));
  return out;
}

export function field(label, control, help) {
  const id = control.id || `f-${Math.random().toString(36).slice(2, 8)}`;
  const target = control.matches?.('input, select, textarea') ? control : control.querySelector?.('input, select, textarea');
  if (target && !target.id) target.id = id;
  return h('div', { class: 'field' }, h('label', { for: target?.id ?? id }, label), control, help ? h('p', { class: 'help' }, help) : null);
}

export function toggleRow(title, desc, input) {
  const id = input.id || `t-${Math.random().toString(36).slice(2, 8)}`;
  input.id = id;
  return h('label', { class: 'toggle-row', for: id }, h('div', { class: 'grow' }, h('div', { class: 't' }, title), desc ? h('div', { class: 'd' }, desc) : null), input);
}

export const sw = (checked, name) => h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked, name });
