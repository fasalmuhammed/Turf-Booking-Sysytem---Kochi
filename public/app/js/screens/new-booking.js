import { get, newIdempotencyKey, post } from '../api.js';
import { topbar } from '../components.js';
import { state } from '../state.js';
import { addDays, busy, dayLabel, dayName, dayNum, field, fmtDuration, fmtRange, fmtTime, h, icon, rupees, sw, toast, todayIST, toggleRow } from '../ui.js';

/** Walk-in / phone booking. Shares the slot calendar with WhatsApp bookings. */
export function render(ctx) {
  const ops = state.me.ops;
  const t = todayIST();
  const key = newIdempotencyKey();
  const sel = {
    date: ctx.query.date || t,
    start: ctx.query.start !== undefined ? Number(ctx.query.start) : null,
    slots: Math.max(1, Math.min(Number(ctx.query.slots) || 1, 12)),
  };
  let daySlots = [];

  const header = topbar({ title: 'New booking', sub: 'Walk-in or phone booking', back: '#/bookings' });
  const dates = h('div', { class: 'chips', role: 'group', 'aria-label': 'Date' });
  const grid = h('div', { class: 'slotgrid', role: 'group', 'aria-label': 'Start time' });
  const slotStatus = h('p', { class: 'muted small' }, ' ');
  const durOut = h('output', null, fmtDuration(sel.slots * ops.slot));
  const minus = h('button', { type: 'button', 'aria-label': 'Shorter', onclick: () => setSlots(sel.slots - 1) }, icon('back', 'sm'));
  const plus = h('button', { type: 'button', 'aria-label': 'Longer', onclick: () => setSlots(sel.slots + 1) }, icon('chev', 'sm'));
  const quoteBox = h('dl', { class: 'kv' });

  const phone = h('input', { type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '98765 43210', maxlength: '16', required: true });
  const name = h('input', { type: 'text', autocomplete: 'off', maxlength: '60', required: true, placeholder: 'Customer name' });
  const paid = h('input', { type: 'number', inputmode: 'numeric', min: '0', placeholder: '0' });
  let method = 'cash';
  const methodSeg = h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'Paid by' },
    [
      ['cash', 'Cash'],
      ['upi', 'UPI'],
      ['card', 'Card'],
    ].map(([v, l]) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(v === method),
          onclick: (e) => {
            method = v;
            for (const b of methodSeg.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
          },
        },
        l,
      ),
    ),
  );
  const notes = h('textarea', { maxlength: '500', placeholder: 'Team name, special requests…', rows: '2' });
  const sendWa = sw(true);
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const submit = h('button', { class: 'btn block', type: 'submit', disabled: true }, 'Confirm booking');

  phone.addEventListener('blur', async () => {
    const digits = phone.value.replace(/\D/g, '');
    if (digits.length < 10 || name.value.trim()) return;
    try {
      const r = await get(`/customers/lookup?phone=${encodeURIComponent(digits)}`);
      if (r.name && !name.value.trim()) {
        name.value = r.name;
        toast(`Returning customer: ${r.name}`);
      }
    } catch {
      /* lookup is a convenience only */
    }
  });

  const form = h(
    'form',
    { class: 'form', onsubmit: onSubmit, novalidate: true },
    h('section', { class: 'form-card' }, h('h2', null, 'When'), dates, slotStatus, grid, h('div', { class: 'field' }, h('span', { class: 'label' }, 'Duration'), h('div', { class: 'stepper' }, minus, durOut, plus))),
    h('section', { class: 'form-card' }, h('h2', null, 'Customer'), field('Mobile number', h('div', { class: 'prefix phone' }, h('span', null, '+91'), phone)), field('Name', name)),
    h(
      'section',
      { class: 'form-card' },
      h('h2', null, 'Payment'),
      quoteBox,
      field('Amount received now', h('div', { class: 'prefix' }, h('span', null, '₹'), paid), 'Leave empty if the customer pays at the turf.'),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Paid by'), methodSeg),
      field('Notes', notes),
      toggleRow('Send WhatsApp confirmation', 'The customer gets the booking ID and details', sendWa),
    ),
    error,
    submit,
  );
  ctx.root.append(header, h('main', { class: 'screen' }, form));

  function drawDates() {
    const items = [];
    const days = Math.max(ops.windowDays, 7) + 7;
    for (let i = 0; i < days; i += 1) {
      const d = addDays(t, i);
      items.push(
        h(
          'button',
          {
            class: 'chip datechip',
            type: 'button',
            'aria-pressed': String(d === sel.date),
            onclick: () => {
              sel.date = d;
              sel.start = null;
              drawDates();
              loadSlots();
            },
          },
          h('span', { class: 'dw' }, i === 0 ? 'Today' : dayName(d)),
          h('span', { class: 'dn' }, String(dayNum(d))),
        ),
      );
    }
    dates.replaceChildren(...items);
    dates.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  const step = () => (daySlots[0] ? daySlots[0].end - daySlots[0].start : ops.slot);

  /** Is [start, start + n slots) free on the loaded day? */
  function fits(start, n) {
    for (let i = 0; i < n; i += 1) {
      const s = daySlots.find((x) => x.start === start + i * step());
      if (!s || s.state !== 'available') return false;
    }
    return true;
  }

  async function loadSlots() {
    grid.replaceChildren(...Array.from({ length: 6 }, () => h('div', { class: 'sk slot-sk', 'aria-hidden': 'true' })));
    slotStatus.textContent = 'Checking free slots…';
    try {
      const res = await get(`/slots?date=${sel.date}`);
      if (!ctx.alive()) return;
      daySlots = res.slots;
      drawGrid();
    } catch (err) {
      slotStatus.textContent = err.message;
    }
  }

  function drawGrid() {
    const free = daySlots.filter((s) => s.state === 'available');
    if (sel.start !== null && !fits(sel.start, 1)) sel.start = null;
    slotStatus.textContent = free.length ? `${dayLabel(sel.date)} · ${free.length} free slot${free.length === 1 ? '' : 's'}` : `No free slots ${dayLabel(sel.date) === 'Today' ? 'left today' : `on ${dayLabel(sel.date)}`}. Pick another date.`;
    grid.replaceChildren(
      ...daySlots
        .filter((s) => s.state !== 'past')
        .map((s) =>
          h(
            'button',
            {
              class: 'slotbtn',
              type: 'button',
              disabled: s.state !== 'available',
              'aria-pressed': String(s.start === sel.start),
              'aria-label': `${fmtRange(s.start, s.end)}${s.state === 'available' ? '' : ', taken'}`,
              onclick: () => {
                sel.start = s.start;
                while (sel.slots > 1 && !fits(sel.start, sel.slots)) sel.slots -= 1;
                drawGrid();
              },
            },
            fmtTime(s.start, true),
          ),
        ),
    );
    setSlots(sel.slots);
  }

  /** Longest booking that fits from the chosen start (server allows up to 12 slots). */
  function maxFit() {
    if (sel.start === null) return 12;
    let n = 1;
    while (n < 12 && fits(sel.start, n + 1)) n += 1;
    return n;
  }

  function setSlots(n) {
    const max = maxFit();
    const v = Math.max(1, Math.min(n, max));
    sel.slots = v;
    durOut.textContent = fmtDuration(v * step());
    minus.disabled = v <= 1;
    plus.disabled = v >= max;
    updateQuote();
  }

  let quoteSeq = 0;
  async function updateQuote() {
    submit.disabled = sel.start === null;
    if (sel.start === null) {
      quoteBox.replaceChildren(h('div', null, h('dt', { class: 'k' }, 'Pick a start time to see the price'), h('dd', { class: 'v' }, '')));
      return;
    }
    const my = ++quoteSeq;
    try {
      const q = await get(`/quote?start=${sel.start}&slots=${sel.slots}`);
      if (my !== quoteSeq || !ctx.alive()) return;
      const end = sel.start + sel.slots * step();
      quoteBox.replaceChildren(
        row('Slot', `${dayLabel(sel.date)}, ${fmtRange(sel.start, end)}`),
        q.discount > 0 ? row(q.note || 'Discount', `− ${rupees(q.discount)}`) : null,
        row('Total', rupees(q.total), 'total'),
      );
      paid.max = String(q.total);
      paid.placeholder = `Up to ${rupees(q.total)}`;
    } catch {
      /* the server re-prices on submit anyway */
    }
  }

  function row(k, v, cls = '') {
    return h('div', { class: cls }, h('dt', { class: 'k' }, k), h('dd', { class: 'v' }, v));
  }

  function onSubmit(e) {
    e.preventDefault();
    error.hidden = true;
    const digits = phone.value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
    const problems = [];
    if (sel.start === null) problems.push('Pick a start time.');
    if (digits.length !== 10) problems.push('Enter a 10-digit mobile number.');
    if (!name.value.trim()) problems.push('Enter the customer’s name.');
    phone.setAttribute('aria-invalid', String(digits.length !== 10));
    name.setAttribute('aria-invalid', String(!name.value.trim()));
    if (problems.length) {
      error.textContent = problems.join(' ');
      error.hidden = false;
      return;
    }
    busy(submit, async () => {
      try {
        const res = await post(
          '/bookings',
          {
            date: sel.date,
            start: sel.start,
            slots: sel.slots,
            name: name.value.trim(),
            phone: digits,
            paid: Number(paid.value) || 0,
            method,
            notes: notes.value.trim(),
            sendWhatsApp: sendWa.checked,
          },
          { idempotencyKey: key },
        );
        toast(`Booked · ${res.booking.code}`);
        state.go(`bookings/${res.booking.id}`);
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
        if (err.status === 409) loadSlots();
      }
    });
  }

  drawDates();
  loadSlots();
}
