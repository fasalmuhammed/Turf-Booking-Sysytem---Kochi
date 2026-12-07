import { get } from '../api.js';
import { bellButton, bookingRow, dayStrip, topbar } from '../components.js';
import { state } from '../state.js';
import { empty, errorBox, h, icon, longDate, rupees, skeleton, todayIST } from '../ui.js';

export function render(ctx) {
  const t = todayIST();
  const name = state.me.tenant.name;
  const header = topbar({ title: name, sub: longDate(t), right: bellButton() }, h('div', { class: 'daystrip' }, h('div', { class: 'sk ds-sk', 'aria-hidden': 'true' })));
  const main = h('main', { class: 'screen' }, skeleton('stats'), skeleton('list', 3));
  ctx.root.append(header, main, h('a', { class: 'fab', href: '#/new', 'aria-label': 'New booking' }, icon('plus'), h('span', null, 'New booking')));

  async function load() {
    try {
      const [home, slots] = await Promise.all([get('/home'), get(`/slots?date=${t}`)]);
      if (!ctx.alive()) return;
      state.pendingPayments = home.pendingPayments;
      const strip = dayStrip(slots.slots, t, { onTap: (s) => state.go(s.bookingId ? `bookings/${s.bookingId}` : `slots?date=${slots.date}&at=${s.start}`) });
      header.querySelector('.daystrip').replaceWith(strip);
      main.replaceChildren(...content(home));
    } catch (err) {
      if (ctx.alive()) main.replaceChildren(errorBox(err, load));
    }
  }
  ctx.onRefresh(load);
  load();
}

function content(home) {
  const pending = home.pendingPayments;
  const stats = h(
    'div',
    { class: 'stat-grid' },
    stat('calendar', "Today's bookings", String(home.todayBookings), '#/bookings?date=' + home.date, home.todayBookings ? 'Booked or awaiting payment' : 'None yet'),
    stat('rupee', 'Collected today', rupees(home.todayCollections), '#/payments', 'Verified payments'),
    stat('grid', 'Free slots today', String(home.availableSlots), `#/slots?date=${home.date}`, home.availableSlots ? 'Still bookable' : 'Fully booked'),
    stat('wallet', 'Payments to verify', String(pending), '#/payments', pending ? 'Tap to check' : 'All checked', pending > 0),
  );

  const upcoming = home.upcoming;
  const list = upcoming.length
    ? h('div', { class: 'list' }, upcoming.map(bookingRow))
    : h(
        'div',
        { class: 'card' },
        empty('calendar', 'No upcoming bookings', 'WhatsApp bookings and the ones you add show up here.', h('a', { class: 'btn secondary', href: '#/new' }, icon('plus', 'sm'), 'Add a booking')),
      );

  return [
    stats,
    pending > 0
      ? h(
          'a',
          { class: 'note amber', href: '#/payments' },
          icon('alert'),
          h('span', { class: 'grow' }, h('b', null, `${pending} payment${pending === 1 ? '' : 's'} waiting for you. `), 'Check your UPI app, then verify so the customer gets confirmed.'),
          icon('chev', 'sm'),
        )
      : null,
    h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, 'Upcoming'), h('a', { class: 'link', href: '#/bookings' }, 'All bookings')), list),
  ];
}

function stat(ic, label, value, href, hint, attn = false) {
  return h('a', { class: ['stat', attn && 'attn'], href }, h('span', { class: 'label' }, icon(ic), label), h('span', { class: 'value' }, value), hint ? h('span', { class: 'hint' }, hint) : null);
}
