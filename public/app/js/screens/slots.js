import { del, get, post } from '../api.js';
import { bellButton, dayStrip, topbar } from '../components.js';
import { state } from '../state.js';
import { addDays, busy, confirmSheet, dayLabel, errorBox, field, fmtRange, fmtTime, h, icon, longDate, rupees, sheet, skeleton, todayIST, toast } from '../ui.js';

const STATE_TEXT = {
  available: 'Free',
  held: 'Awaiting payment',
  pending_verification: 'Payment to verify',
  confirmed: 'Booked',
  completed: 'Played',
  blocked: 'Blocked',
  past: 'Past',
};

export function render(ctx) {
  let date = ctx.query.date || todayIST();
  let focusAt = ctx.query.at !== undefined ? Number(ctx.query.at) : null;
  const selected = new Set();
  let data = null;
  let showEarlier = false;

  const head = h('div');
  const header = topbar({ title: 'Slots', right: bellButton(), sticky: true }, head);
  const list = h('div', { class: 'list' });
  const main = h('main', { class: 'screen flush' }, skeleton('list', 6));
  const selbar = h('div', { class: 'selbar', hidden: true });
  ctx.root.append(header, main, selbar);
  ctx.onCleanup(() => selbar.remove());

  function setDate(d) {
    date = d;
    selected.clear();
    history.replaceState(null, '', `#/slots?date=${d}`);
    load();
  }

  function drawHead() {
    const picker = h('input', { type: 'date', value: date, 'aria-label': 'Pick a date', onchange: (e) => e.target.value && setDate(e.target.value) });
    const nav = h(
      'div',
      { class: 'datenav' },
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Previous day', onclick: () => setDate(addDays(date, -1)) }, icon('left')),
      h('label', { class: 'label' }, h('span', null, /^(Today|Tomorrow|Yesterday)$/.test(dayLabel(date)) ? `${dayLabel(date)}, ${longDate(date).split(', ')[1]}` : longDate(date)), picker),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Next day', onclick: () => setDate(addDays(date, 1)) }, icon('right')),
    );
    const parts = [nav];
    if (data) {
      parts.push(
        h(
          'div',
          { class: 'counts' },
          h('div', null, h('div', { class: 'n' }, String(data.counts.available)), h('div', { class: 'l' }, 'Free')),
          h('div', null, h('div', { class: 'n' }, String(data.counts.booked)), h('div', { class: 'l' }, 'Booked')),
          h('div', null, h('div', { class: 'n' }, String(data.counts.blocked)), h('div', { class: 'l' }, 'Blocked')),
        ),
        dayStrip(data.slots, date, { onTap: (s) => scrollToSlot(s.start), legend: false }),
      );
    }
    head.replaceChildren(...parts);
  }

  function scrollToSlot(start) {
    const el = list.querySelector(`[data-start="${start}"]`);
    if (!el && !showEarlier && data?.slots.some((x) => x.start === start)) {
      showEarlier = true;
      drawList();
      return scrollToSlot(start);
    }
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  let loadSeq = 0;
  async function load() {
    const my = ++loadSeq;
    drawHead();
    try {
      const res = await get(`/slots?date=${date}`);
      if (!ctx.alive() || my !== loadSeq) return;
      data = res;
      for (const s of [...selected]) if (!res.slots.some((x) => x.start === s && x.state === 'available')) selected.delete(s);
      drawHead();
      drawList();
      if (focusAt !== null) {
        const at = focusAt;
        focusAt = null;
        requestAnimationFrame(() => scrollToSlot(at));
      }
    } catch (err) {
      if (ctx.alive()) main.replaceChildren(errorBox(err, load));
    }
  }

  function drawList() {
    if (!data.slots.length) {
      main.replaceChildren(h('div', { class: 'card pad' }, h('p', { class: 'muted' }, 'The turf is closed on this day. Change opening hours in Settings.')));
      return;
    }
    // earlier, unbooked slots of today are noise: fold them behind one row
    const earlier = data.slots.filter((x) => x.state === 'past' && !x.bookingId);
    const rest = showEarlier ? data.slots : data.slots.filter((x) => !earlier.includes(x));
    const rows = rest.map(slotRow);
    if (earlier.length && !showEarlier) {
      rows.unshift(
        h(
          'button',
          {
            class: 'earlier',
            type: 'button',
            onclick: () => {
              showEarlier = true;
              drawList();
            },
          },
          `Show ${earlier.length} earlier slot${earlier.length === 1 ? '' : 's'}`,
        ),
      );
    }
    list.replaceChildren(...rows);
    main.replaceChildren(h('p', { class: 'muted small' }, 'Tap free slots to block them or book them for a walk-in.'), list);
    drawSelbar();
  }

  function slotRow(s) {
    const isFree = s.state === 'available';
    const what =
      s.state === 'blocked'
        ? s.blockReason || 'Blocked'
        : s.customerName
          ? s.customerName
          : isFree
            ? rupees(s.price)
            : s.state === 'past'
              ? '—'
              : STATE_TEXT[s.state];
    const tone = { available: 'free', held: 'grey', pending_verification: 'amber', confirmed: 'green', completed: 'grey', blocked: 'grey', past: 'grey' }[s.state];
    const label = s.state === 'past' ? (s.bookingId ? 'Played' : 'Not booked') : STATE_TEXT[s.state];
    const sub = h('span', { class: 'sub' }, h('span', { class: `pill ${tone}` }, label), s.bookingCode ? h('span', null, s.bookingCode) : s.state === 'blocked' ? h('span', null, 'Tap to unblock') : null);
    const attrs = { class: ['slot-row', s.state], dataset: { start: String(s.start) } };
    const inner = [
      h('span', { class: 'tm' }, fmtTime(s.start, true), h('span', { class: 'to' }, `to ${fmtTime(s.end, true)}`)),
      h('span', { class: 'grow' }, h('span', { class: 'what' }, what), sub),
    ];
    if (s.bookingId) return h('a', { ...attrs, href: `#/bookings/${s.bookingId}` }, inner, icon('chev', 'sm chev'));
    if (s.state === 'blocked') return h('button', { ...attrs, type: 'button', onclick: () => unblock(s) }, inner, icon('unlock', 'sm'));
    if (isFree) {
      return h(
        'button',
        {
          ...attrs,
          type: 'button',
          'aria-pressed': String(selected.has(s.start)),
          'aria-label': `${fmtRange(s.start, s.end)}, free, ${rupees(s.price)}`,
          onclick: (e) => {
            if (selected.has(s.start)) selected.delete(s.start);
            else selected.add(s.start);
            e.currentTarget.setAttribute('aria-pressed', String(selected.has(s.start)));
            drawSelbar();
          },
        },
        inner,
        h('span', { class: 'check', 'aria-hidden': 'true' }, icon('check', 'sm')),
      );
    }
    return h('div', attrs, inner);
  }

  /** Selected starts form one unbroken run? */
  function contiguous(starts) {
    const step = data.slots[0].end - data.slots[0].start;
    return starts.every((s, i) => i === 0 || s - starts[i - 1] === step);
  }

  function drawSelbar() {
    if (!selected.size) {
      selbar.hidden = true;
      return;
    }
    const starts = [...selected].sort((a, b) => a - b);
    const step = data.slots[0].end - data.slots[0].start;
    const canBook = contiguous(starts);
    selbar.hidden = false;
    selbar.replaceChildren(
      h(
        'div',
        { class: 'selbar-inner' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Clear selection', onclick: clearSel }, icon('close')),
        h('div', { class: 'info' }, h('b', null, `${selected.size} slot${selected.size === 1 ? '' : 's'}`), canBook ? fmtRange(starts[0], starts[starts.length - 1] + step) : 'Not one block of time'),
        h('button', { class: 'btn secondary sm', type: 'button', onclick: () => block(starts) }, icon('lock', 'sm'), 'Block'),
        canBook ? h('a', { class: 'btn sm', href: `#/new?date=${date}&start=${starts[0]}&slots=${starts.length}` }, 'Book') : null,
      ),
    );
  }

  function clearSel() {
    selected.clear();
    for (const el of list.querySelectorAll('[aria-pressed="true"]')) el.setAttribute('aria-pressed', 'false');
    drawSelbar();
  }

  function block(starts) {
    sheet(`Block ${starts.length} slot${starts.length === 1 ? '' : 's'}`, (close) => {
      const reasons = ['Maintenance', 'Private event', 'Tournament', 'Rain'];
      const reason = h('input', { type: 'text', maxlength: '100', placeholder: 'For example: maintenance' });
      const submit = h('button', { class: 'btn block', type: 'submit' }, icon('lock', 'sm'), 'Block slots');
      return h(
        'form',
        {
          class: 'form',
          onsubmit: (e) => {
            e.preventDefault();
            busy(submit, async () => {
              await post('/slots/block', { date, starts, reason: reason.value.trim() });
              toast(`${starts.length} slot${starts.length === 1 ? '' : 's'} blocked`);
              close(true);
            });
          },
        },
        h('p', { class: 'lead' }, `${dayLabel(date)}: ${starts.map((s) => fmtTime(s, true)).join(', ')}. Customers won't see these on WhatsApp.`),
        h(
          'div',
          { class: 'chips' },
          reasons.map((r) =>
            h(
              'button',
              {
                class: 'chip',
                type: 'button',
                onclick: () => {
                  reason.value = r;
                },
              },
              r,
            ),
          ),
        ),
        field('Reason (only you see this)', reason),
        submit,
      );
    }).then((ok) => {
      if (ok) {
        selected.clear();
        load();
      }
    });
  }

  async function unblock(s) {
    const ok = await confirmSheet({
      title: 'Unblock this slot?',
      message: `${dayLabel(date)}, ${fmtRange(s.start, s.end)}${s.blockReason ? ` (${s.blockReason})` : ''} becomes bookable on WhatsApp again.`,
      confirmLabel: 'Unblock',
    });
    if (!ok) return;
    try {
      await del(`/slots/block/${s.blockId}`);
      toast('Slot unblocked');
      load();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  ctx.onRefresh(load);
  load();
  state.slotsDate = date;
}
