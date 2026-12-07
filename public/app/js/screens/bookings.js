import { get } from '../api.js';
import { bellButton, bookingCard, topbar } from '../components.js';
import { state } from '../state.js';
import { addDays, dayLabel, dayName, dayNum, empty, errorBox, h, icon, skeleton, todayIST } from '../ui.js';

const FILTERS = [
  ['all', 'All'],
  ['confirmed', 'Confirmed'],
  ['pending', 'Pending'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
];

export function render(ctx) {
  const t = todayIST();
  const q = { status: ctx.query.status || 'all', date: ctx.query.date || '', q: ctx.query.q || '' };

  const search = h('input', { type: 'search', placeholder: 'Search name, phone or booking ID', value: q.q, enterkeyhint: 'search', 'aria-label': 'Search bookings' });
  let searchTimer;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      q.q = search.value.trim();
      sync();
      load();
    }, 300);
  });

  const header = topbar({ title: 'Bookings', right: bellButton() }, h('div', { class: 'search', role: 'search' }, icon('search', 'sm'), search));

  const dates = h('div', { class: 'chips', role: 'group', 'aria-label': 'Date' });
  const filters = h('div', { class: 'chips', role: 'group', 'aria-label': 'Status' });
  const list = h('div', { class: 'stack' }, skeleton('list', 5));
  const main = h('main', { class: 'screen flush' }, h('div', { class: 'stack' }, dates, filters), list);
  ctx.root.append(header, main, h('a', { class: 'fab', href: `#/new${q.date ? `?date=${q.date}` : ''}`, 'aria-label': 'New booking' }, icon('plus'), h('span', null, 'New booking')));

  function drawDates() {
    const chip = (value, top, bottom, wide = false) =>
      h(
        'button',
        {
          class: ['chip', 'datechip', wide && 'wide'],
          type: 'button',
          'aria-pressed': String(q.date === value),
          onclick: () => {
            q.date = value;
            sync();
            drawDates();
            load();
          },
        },
        h('span', { class: 'dw' }, top),
        h('span', { class: 'dn' }, bottom),
      );
    const all = h(
      'button',
      {
        class: 'chip datechip wide all',
        type: 'button',
        'aria-pressed': String(!q.date),
        onclick: () => {
          q.date = '';
          sync();
          drawDates();
          load();
        },
      },
      'All dates',
    );
    const items = [all];
    for (let i = -1; i < 8; i += 1) {
      const d = addDays(t, i);
      items.push(chip(d, i === 0 ? 'Today' : i === -1 ? 'Yest.' : dayName(d), String(dayNum(d))));
    }
    const inRange = !q.date || items.some((c) => c.getAttribute('aria-pressed') === 'true');
    const pick = h('input', {
      type: 'date',
      'aria-label': 'Pick a date',
      value: q.date,
      onchange: (e) => {
        if (!e.target.value) return;
        q.date = e.target.value;
        sync();
        drawDates();
        load();
      },
    });
    items.push(
      h(
        'label',
        { class: 'chip datechip wide picker', 'aria-pressed': String(!inRange) },
        h('span', { class: 'dw' }, inRange ? 'Other' : dayName(q.date)),
        h('span', { class: 'dn' }, inRange ? h('span', null, icon('calendar', 'sm')) : `${dayNum(q.date)}`),
        pick,
      ),
    );
    dates.replaceChildren(...items);
    dates.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  function drawFilters() {
    filters.replaceChildren(
      ...FILTERS.map(([value, label]) =>
        h(
          'button',
          {
            class: 'chip',
            type: 'button',
            'aria-pressed': String(q.status === value),
            onclick: () => {
              q.status = value;
              sync();
              drawFilters();
              load();
            },
          },
          label,
        ),
      ),
    );
  }

  function sync() {
    const p = new URLSearchParams();
    if (q.status !== 'all') p.set('status', q.status);
    if (q.date) p.set('date', q.date);
    if (q.q) p.set('q', q.q);
    const s = p.toString();
    history.replaceState(null, '', `#/bookings${s ? `?${s}` : ''}`);
  }

  let loadSeq = 0;
  async function load() {
    const my = ++loadSeq;
    const p = new URLSearchParams({ status: q.status });
    if (q.date) p.set('date', q.date);
    if (q.q) p.set('q', q.q);
    try {
      const res = await get(`/bookings?${p}`);
      if (!ctx.alive() || my !== loadSeq) return;
      list.replaceChildren(...draw(res.bookings));
    } catch (err) {
      if (ctx.alive()) list.replaceChildren(errorBox(err, load));
    }
  }

  function draw(bookings) {
    if (!bookings.length) {
      if (q.q) return [empty('search', `Nothing found for “${q.q}”`, 'Try a phone number, a name or a booking ID like PZ1024.')];
      const what = q.status === 'all' ? 'bookings' : `${FILTERS.find((f) => f[0] === q.status)[1].toLowerCase()} bookings`;
      return [empty('calendar', q.date ? `No ${what} for ${dayLabel(q.date)}` : `No ${what} yet`, 'WhatsApp bookings appear here as soon as a customer picks a slot.', h('a', { class: 'btn secondary', href: `#/new${q.date ? `?date=${q.date}` : ''}` }, icon('plus', 'sm'), 'Add a booking'))];
    }
    if (q.date) return bookings.map(bookingCard);
    // group by day when showing all dates; earliest game first within a day
    const byDay = new Map();
    for (const b of bookings) byDay.set(b.date, [...(byDay.get(b.date) ?? []), b]);
    const days = [...byDay.keys()];
    const future = days.filter((d) => d >= t).sort();
    const past = days.filter((d) => d < t).sort().reverse();
    bookings = [...future, ...past].flatMap((d) => byDay.get(d).sort((x, y) => x.start - y.start));
    const out = [];
    let last = '';
    for (const b of bookings) {
      if (b.date !== last) {
        out.push(h('h2', { class: 'day-label' }, dayLabel(b.date, true)));
        last = b.date;
      }
      out.push(bookingCard(b));
    }
    return out;
  }

  drawDates();
  drawFilters();
  ctx.onRefresh(load);
  load();
  state.lastBookingsQuery = q;
}
