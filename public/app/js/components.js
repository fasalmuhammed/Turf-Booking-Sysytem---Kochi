// Building blocks shared by several screens.
import { state } from './state.js';
import { dayLabel, fmtRange, fmtTime, h, icon, nowMinutesIST, rupees, statusPill, todayIST } from './ui.js';

/** Navy header band. `children` render under the title row. */
export function topbar({ title, sub, back, right, sticky = false }, ...children) {
  return h(
    'header',
    { class: ['topbar', sticky && 'sticky'] },
    h(
      'div',
      { class: 'topbar-row' },
      back ? h('a', { class: 'icon-btn back-btn', href: back, 'aria-label': 'Back', onclick: backHandler(back) }, icon('back')) : null,
      h('div', { class: 'titles' }, h('h1', null, title), sub ? h('p', { class: 'sub' }, sub) : null),
      right ?? null,
    ),
    children,
  );
}

/** Go back in history when the user navigated inside the app, otherwise follow the link. */
let inAppNavs = 0;
window.addEventListener('hashchange', () => {
  inAppNavs += 1;
});
function backHandler() {
  return (e) => {
    if (inAppNavs > 0) {
      e.preventDefault();
      inAppNavs = Math.max(0, inAppNavs - 2); // the back navigation itself fires hashchange
      history.back();
    }
  };
}

export function bellButton() {
  return h(
    'a',
    { class: 'icon-btn', href: '#/notifications', 'aria-label': 'Notifications' },
    icon('bell'),
    h('span', { class: 'badge', dataset: { unread: '' }, hidden: !state.unread }, state.unread > 9 ? '9+' : String(state.unread)),
  );
}

/* ------------------------------------------------------------ day strip */

const STATE_NAME = {
  available: 'free',
  held: 'on hold',
  pending_verification: 'payment to verify',
  confirmed: 'booked',
  completed: 'played',
  blocked: 'blocked',
  past: 'past',
};

/**
 * The signature view: the operating day as one ribbon, one cell per slot,
 * coloured by state, with a marker at the current time.
 */
export function dayStrip(slots, date, { onTap, legend = true } = {}) {
  if (!slots.length) return h('p', { class: 'sub' }, 'Closed on this day.');
  const first = slots[0].start;
  const last = slots[slots.length - 1].end;
  const bar = h(
    'div',
    { class: 'daystrip-bar', role: 'list', 'aria-label': 'Slots for the day' },
    slots.map((s) => {
      const cls = ['ds-cell', s.state];
      if (s.state === 'past' && s.bookingId) cls.push('confirmed');
      const label = `${fmtRange(s.start, s.end)}: ${STATE_NAME[s.state] ?? s.state}${s.customerName ? `, ${s.customerName}` : ''}`;
      return h('button', { class: cls, type: 'button', role: 'listitem', title: label, 'aria-label': label, onclick: () => onTap?.(s) });
    }),
  );
  if (date === todayIST()) {
    let now = nowMinutesIST();
    if (now < first && now + 1440 <= last) now += 1440;
    if (now >= first && now <= last) {
      const marker = h('span', { class: 'ds-now', 'aria-hidden': 'true' });
      marker.style.left = `${((now - first) / (last - first)) * 100}%`;
      bar.append(marker);
    }
  }
  const mid = slots[Math.floor(slots.length / 2)];
  return h(
    'div',
    { class: 'daystrip' },
    bar,
    h('div', { class: 'daystrip-scale' }, h('span', null, fmtTime(first, true)), h('span', null, fmtTime(mid.start, true)), h('span', null, fmtTime(last, true))),
    legend
      ? h(
          'div',
          { class: 'legend' },
          [
            ['available', 'Free', true],
            ['confirmed', 'Booked', slots.some((s) => s.state === 'confirmed' || s.state === 'completed' || (s.state === 'past' && s.bookingId))],
            ['held', 'Awaiting payment', slots.some((s) => s.state === 'held')],
            ['pending_verification', 'To verify', slots.some((s) => s.state === 'pending_verification')],
            ['blocked', 'Blocked', slots.some((s) => s.state === 'blocked')],
          ]
            .filter(([, , show]) => show)
            .map(([k, l]) => h('span', null, h('i', { class: k }), l)),
        )
      : null,
  );
}

/* ------------------------------------------------------------ bookings */

/** Compact row: time box, customer, status. Used on Home. */
export function bookingRow(b) {
  return h(
    'a',
    { class: 'row', href: `#/bookings/${b.id}` },
    h('div', { class: 'timebox' }, h('span', { class: 't' }, fmtTime(b.start, true)), h('span', { class: 'd' }, dayLabel(b.date))),
    h('div', { class: 'grow' }, h('div', { class: 'title' }, b.name || 'Customer'), h('div', { class: 'meta' }, `${b.code} · ${fmtRange(b.start, b.end)}`)),
    h('div', { class: 'end' }, statusPill(b.status), b.due > 0 && b.status === 'confirmed' ? h('span', { class: 'small muted money' }, `${rupees(b.due)} due`) : null),
  );
}

/** Full card used on the Bookings tab. */
export function bookingCard(b) {
  const money =
    b.status === 'cancelled'
      ? b.refundDue > 0
        ? h('span', { class: 'money' }, `Refund due ${rupees(b.refundDue)}`)
        : h('span', null, b.cancelReason || 'Cancelled')
      : b.due > 0
        ? h('span', { class: 'money' }, `${rupees(b.paid)} paid · `, h('b', null, `${rupees(b.due)} due`))
        : h('span', { class: 'money' }, `${rupees(b.total)} · fully paid`);
  return h(
    'a',
    { class: 'bcard', href: `#/bookings/${b.id}` },
    h(
      'div',
      { class: 'bcard-top' },
      h('div', { class: 'grow' }, h('div', { class: 'who' }, b.name || 'Customer'), h('div', { class: 'when' }, `${dayLabel(b.date)} · ${fmtRange(b.start, b.end)}`)),
      statusPill(b.status),
    ),
    h('div', { class: 'bcard-foot' }, h('span', { class: 'code' }, b.code, b.source === 'owner' ? ' · Walk-in' : ' · WhatsApp'), money),
  );
}
