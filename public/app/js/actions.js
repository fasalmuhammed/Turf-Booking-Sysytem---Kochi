// Booking and payment actions, each as a bottom sheet. Every money action
// carries an idempotency key so a double tap or a retried request applies once.
import { get, newIdempotencyKey, post } from './api.js';
import { addDays, busy, confirmSheet, dayLabel, dayName, dayNum, field, fmtRange, fmtTime, h, rupees, sheet, sw, toast, todayIST, toggleRow } from './ui.js';
import { state } from './state.js';

function methodSeg(initial = 'cash') {
  let value = initial;
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Payment method' });
  for (const [v, label] of [
    ['cash', 'Cash'],
    ['upi', 'UPI'],
    ['card', 'Card'],
  ]) {
    seg.append(
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(v === value),
          onclick: (e) => {
            value = v;
            for (const b of seg.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
          },
        },
        label,
      ),
    );
  }
  return { el: seg, get: () => value };
}

function errorSlot() {
  const el = h('p', { class: 'form-error', role: 'alert', hidden: true });
  return {
    el,
    show(msg) {
      el.textContent = msg;
      el.hidden = false;
    },
    hide() {
      el.hidden = true;
    },
  };
}

/** Record a cash / UPI / card payment against a booking. */
export function recordPaymentSheet(b) {
  const key = newIdempotencyKey();
  return sheet('Record payment', (close) => {
    const amount = h('input', { type: 'number', inputmode: 'numeric', min: '1', max: String(b.due || b.total), value: String(b.due || ''), required: true });
    const ref = h('input', { type: 'text', maxlength: '64', placeholder: 'Optional', autocomplete: 'off' });
    const method = methodSeg('cash');
    const err = errorSlot();
    const submit = h('button', { class: 'btn success block', type: 'submit' }, 'Save payment');
    const form = h(
      'form',
      {
        class: 'form',
        onsubmit: (e) => {
          e.preventDefault();
          err.hide();
          const value = Number(amount.value);
          if (!Number.isInteger(value) || value < 1) return err.show('Enter the amount received, in rupees.');
          if (value > b.due) return err.show(`Only ${rupees(b.due)} is due on this booking.`);
          busy(submit, async () => {
            const res = await post(`/bookings/${b.id}/payments`, { amount: value, method: method.get(), reference: ref.value.trim() }, { idempotencyKey: key });
            toast(res.booking.due > 0 ? `${rupees(value)} recorded · ${rupees(res.booking.due)} still due` : `${rupees(value)} recorded · fully paid`);
            close(res.booking);
          });
        },
      },
      h('p', { class: 'lead' }, `${b.name} · ${b.code}`, h('br'), h('span', { class: 'muted small' }, `${rupees(b.paid)} paid of ${rupees(b.total)} · ${rupees(b.due)} due`)),
      field('Amount received', h('div', { class: 'prefix' }, h('span', null, '₹'), amount)),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Paid by'), method.el),
      field('UPI reference (UTR)', ref, 'Helps you match it in your bank app later.'),
      err.el,
      submit,
    );
    return form;
  });
}

/** Verify a payment the customer sent on WhatsApp. */
export async function verifyPayment(p, btn) {
  return busy(btn, async () => {
    const res = await post(`/payments/${p.id}/verify`);
    if (res.conflict) toast('Payment saved, but the slot was taken meanwhile. A refund is now due.', 'err');
    else if (res.duplicate) toast('This payment was already verified.');
    else toast(res.booking.status === 'confirmed' ? `Verified · ${res.booking.code} confirmed` : 'Payment verified');
    return res.booking;
  });
}

/** Reject a payment with a reason the customer will see. */
export function rejectPaymentSheet(p) {
  return sheet('Reject payment', (close) => {
    const reasons = ['Payment not received', 'Wrong amount', 'Screenshot unclear', 'Duplicate screenshot'];
    const reason = h('input', { type: 'text', maxlength: '200', value: reasons[0] });
    const chips = h(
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
    );
    const submit = h('button', { class: 'btn danger-solid block', type: 'submit' }, 'Reject payment');
    return h(
      'form',
      {
        class: 'form',
        onsubmit: (e) => {
          e.preventDefault();
          busy(submit, async () => {
            const res = await post(`/payments/${p.id}/reject`, { reason: reason.value.trim() || reasons[0] });
            toast('Payment rejected · customer asked to pay again');
            close(res.booking);
          });
        },
      },
      h('p', { class: 'lead' }, `The customer gets this reason on WhatsApp and can send the payment again. Their slot stays held for a few more minutes.`),
      chips,
      field('Reason', reason),
      submit,
    );
  });
}

/** Cancel a booking, optionally telling the customer. */
export function cancelSheet(b) {
  return sheet('Cancel booking', (close) => {
    const reason = h('input', { type: 'text', maxlength: '200', placeholder: 'For example: rain, maintenance' });
    const notify = sw(true);
    const submit = h('button', { class: 'btn danger-solid block', type: 'submit' }, 'Cancel booking');
    return h(
      'form',
      {
        class: 'form',
        onsubmit: (e) => {
          e.preventDefault();
          busy(submit, async () => {
            const res = await post(`/bookings/${b.id}/cancel`, { reason: reason.value.trim(), notifyCustomer: notify.checked });
            toast(res.booking.refundDue > 0 ? `Cancelled · refund ${rupees(res.booking.refundDue)} due` : 'Booking cancelled · slot is free again');
            close(res.booking);
          });
        },
      },
      h('p', { class: 'lead' }, `${b.name} · ${dayLabel(b.date)}, ${fmtRange(b.start, b.end)}. The slot opens up for others right away.`),
      b.paid > 0 ? h('p', { class: 'note amber' }, `${rupees(b.paid)} has been paid. You can record the refund from the booking after cancelling.`) : null,
      field('Reason (optional)', reason),
      h('div', { class: 'card' }, toggleRow('Message the customer', 'Sends the cancellation on WhatsApp', notify)),
      submit,
    );
  });
}

/** Record a refund paid back to the customer. */
export function refundSheet(b) {
  const key = newIdempotencyKey();
  return sheet('Record refund', (close) => {
    const amount = h('input', { type: 'number', inputmode: 'numeric', min: '1', max: String(b.paid), value: String(b.refundDue || b.paid) });
    const ref = h('input', { type: 'text', maxlength: '64', placeholder: 'Optional' });
    const err = errorSlot();
    const submit = h('button', { class: 'btn block', type: 'submit' }, 'Save refund');
    return h(
      'form',
      {
        class: 'form',
        onsubmit: (e) => {
          e.preventDefault();
          const value = Number(amount.value);
          if (!Number.isInteger(value) || value < 1 || value > b.paid) return err.show(`Enter an amount up to ${rupees(b.paid)}.`);
          busy(submit, async () => {
            const res = await post(`/bookings/${b.id}/refund`, { amount: value, reference: ref.value.trim() }, { idempotencyKey: key });
            toast(`Refund of ${rupees(value)} recorded`);
            close(res.booking);
          });
        },
      },
      h('p', { class: 'lead' }, `Send the money back first (UPI or cash), then record it here. The customer is told on WhatsApp.`),
      field('Amount refunded', h('div', { class: 'prefix' }, h('span', null, '₹'), amount)),
      field('UPI reference (UTR)', ref),
      err.el,
      submit,
    );
  });
}

/** Move a booking to another free slot of the same length. */
export function rescheduleSheet(b) {
  return sheet('Reschedule', (close) => {
    const length = b.end - b.start;
    const windowDays = Math.max(state.me?.ops?.windowDays ?? 7, 7);
    let date = b.date;
    let chosen = null;
    const dates = h('div', { class: 'chips' });
    const grid = h('div', { class: 'slotgrid' });
    const status = h('p', { class: 'muted small' });
    const notify = sw(true);
    const submit = h('button', { class: 'btn block', type: 'submit', disabled: true }, 'Move booking');

    const t = todayIST();
    for (let i = 0; i < windowDays; i += 1) {
      const d = addDays(t, i);
      dates.append(
        h(
          'button',
          {
            class: 'chip datechip',
            type: 'button',
            'aria-pressed': String(d === date),
            onclick: (e) => {
              date = d;
              for (const c of dates.children) c.setAttribute('aria-pressed', String(c === e.currentTarget));
              load();
            },
          },
          h('span', { class: 'dw' }, i === 0 ? 'Today' : dayName(d)),
          h('span', { class: 'dn' }, String(dayNum(d))),
        ),
      );
    }

    async function load() {
      chosen = null;
      submit.disabled = true;
      grid.replaceChildren();
      status.textContent = 'Loading free slots…';
      try {
        const res = await get(`/slots?date=${date}`);
        const byStart = new Map(res.slots.map((s) => [s.start, s]));
        const free = (s) => s && (s.state === 'available' || (s.bookingId === b.id && s.state !== 'past'));
        const starts = res.slots.filter((s) => {
          for (let m = s.start; m < s.start + length; m += res.slots[0] ? res.slots[0].end - res.slots[0].start : 60) if (!free(byStart.get(m))) return false;
          return true;
        });
        status.textContent = starts.length ? `${starts.length} start times free for ${length / 60} hr` : 'No free time on this day for the same length. Try another date.';
        for (const s of starts) {
          const same = date === b.date && s.start === b.start;
          grid.append(
            h(
              'button',
              {
                class: 'slotbtn',
                type: 'button',
                disabled: same,
                'aria-pressed': 'false',
                title: same ? 'Current slot' : undefined,
                onclick: (e) => {
                  chosen = s.start;
                  for (const c of grid.children) c.setAttribute('aria-pressed', String(c === e.currentTarget));
                  submit.disabled = false;
                },
              },
              fmtTime(s.start, true),
            ),
          );
        }
      } catch (err) {
        status.textContent = err.message;
      }
    }
    load();

    return h(
      'form',
      {
        class: 'form',
        onsubmit: (e) => {
          e.preventDefault();
          if (chosen === null) return;
          busy(submit, async () => {
            const res = await post(`/bookings/${b.id}/reschedule`, { date, start: chosen, notifyCustomer: notify.checked });
            toast(`Moved to ${dayLabel(res.booking.date)}, ${fmtRange(res.booking.start, res.booking.end)}`);
            close(res.booking);
          });
        },
      },
      h('p', { class: 'lead' }, `Now: ${dayLabel(b.date)}, ${fmtRange(b.start, b.end)}`),
      dates,
      status,
      grid,
      h('div', { class: 'card' }, toggleRow('Message the customer', 'Sends the new time on WhatsApp', notify)),
      submit,
    );
  });
}

export async function markCompleted(b, btn) {
  const ok = await confirmSheet({ title: 'Mark as completed?', message: `${b.name} played ${dayLabel(b.date)}, ${fmtRange(b.start, b.end)}.`, confirmLabel: 'Mark completed', tone: 'success' });
  if (!ok) return undefined;
  return busy(btn, async () => {
    const res = await post(`/bookings/${b.id}/complete`);
    toast('Marked as completed');
    return res.booking;
  });
}
