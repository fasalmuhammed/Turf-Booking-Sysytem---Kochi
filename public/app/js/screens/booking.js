import { cancelSheet, markCompleted, recordPaymentSheet, refundSheet, rejectPaymentSheet, rescheduleSheet, verifyPayment } from '../actions.js';
import { get } from '../api.js';
import { topbar } from '../components.js';
import { ago, dayLabel, errorBox, fmtDuration, fmtRange, fmtTime, h, icon, initials, longDate, METHOD_LABEL, payPill, phoneDisplay, rupees, skeleton, slotDay, stamp, statusPill, viewImage } from '../ui.js';

const ACTION_TEXT = {
  held: 'Slot held on WhatsApp',
  released: 'Released by the customer',
  revived: 'Hold restored for a late payment',
  hold_expired: 'Hold expired',
  payment_requested: 'Payment requested',
  payment_submitted: 'Customer sent payment proof',
  payment_proof_added: 'More payment proof sent',
  payment_verified: 'Payment received',
  payment_rejected: 'Payment rejected',
  confirmed: 'Booking confirmed',
  created: 'Booking created',
  cancelled: 'Cancelled',
  rescheduled: 'Rescheduled',
  completed: 'Marked as completed',
  refunded: 'Refund recorded',
};

/** Turns raw activity details into something readable. */
function detailText(a) {
  if (a.action === 'rescheduled') {
    const m = /^(\d{4}-\d{2}-\d{2}) (\d+) → (\d{4}-\d{2}-\d{2}) (\d+)$/.exec(a.details);
    if (m) return `${dayLabel(m[1])} ${fmtTime(Number(m[2]), true)} → ${dayLabel(m[3])} ${fmtTime(Number(m[4]), true)}`;
  }
  if (a.action === 'held' || a.action === 'payment_requested') return '';
  return a.details.replace(/via upi/i, 'via UPI').replace(/via cash/i, 'in cash');
}

const ACTOR = { customer: 'Customer', owner: 'You', system: 'Cloudex' };

export function render(ctx) {
  const id = Number(ctx.params.id);
  let header = topbar({ title: 'Booking', back: '#/bookings' });
  const main = h('main', { class: 'screen' }, skeleton('list', 4));
  ctx.root.append(header, main);

  async function load() {
    try {
      const data = await get(`/bookings/${id}`);
      if (!ctx.alive()) return;
      draw(data);
    } catch (err) {
      if (ctx.alive()) main.replaceChildren(errorBox(err, load));
    }
  }

  const after = (b) => {
    if (b) load();
  };

  function draw({ booking: b, payments, activity, can }) {
    document.title = `${b.code} · Cloudex`;
    const next = topbar(
        { title: b.code, back: '#/bookings' },
        h(
          'div',
          { class: 'detail-hero' },
          h('span', { class: 'when' }, fmtRange(b.start, b.end)),
          h('span', { class: 'day' }, `${longDate(slotDay(b.date, b.start))} · ${fmtDuration(b.end - b.start)}${b.start >= 1440 ? ' (after midnight)' : ''}`),
          h('div', { class: 'pills' }, statusPill(b.status), b.status !== 'cancelled' && b.status !== 'expired' ? payPill(b.paymentStatus) : null),
        ),
      );
    header.replaceWith(next);
    header = next;

    const pending = payments.filter((p) => p.status === 'pending');
    const sections = [];

    if (b.status === 'held' && b.holdExpiresAt) {
      const mins = Math.max(0, Math.ceil((b.holdExpiresAt - Date.now()) / 60000));
      sections.push(h('p', { class: 'note' }, `The customer is choosing on WhatsApp. This hold ends in ${mins} min unless they pay.`));
    }
    if (b.status === 'pending_payment' && b.holdExpiresAt) {
      const mins = Math.max(0, Math.ceil((b.holdExpiresAt - Date.now()) / 60000));
      sections.push(h('p', { class: 'note' }, `Waiting for the ${rupees(b.advance)} advance. The slot is released in ${mins} min if no payment comes in.`));
    }
    if (b.refundDue > 0) sections.push(h('p', { class: 'note amber' }, `Refund of ${rupees(b.refundDue)} is due to the customer.`));

    // payments waiting for the owner come first
    for (const p of pending) sections.push(pendingCard(p, after));

    sections.push(
      h(
        'section',
        { class: 'card pad' },
        h(
          'div',
          { class: 'contact' },
          h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(b.name)),
          h('div', { class: 'grow' }, h('div', { class: 'name' }, b.name || 'Customer'), h('div', { class: 'phone' }, phoneDisplay(b.phone))),
          h('a', { class: 'round-btn', href: `tel:+${b.phone}`, 'aria-label': `Call ${b.name}` }, icon('phone')),
          h('a', { class: 'round-btn wa', href: `https://wa.me/${b.phone}`, target: '_blank', rel: 'noopener', 'aria-label': `WhatsApp ${b.name}` }, icon('chat')),
        ),
      ),
    );

    sections.push(
      h(
        'section',
        { class: 'card pad' },
        h(
          'dl',
          { class: 'kv' },
          kv('Booked via', b.source === 'owner' ? 'Walk-in / phone' : 'WhatsApp'),
          b.sport ? kv('Sport', b.sport) : null,
          kv('Slot price', rupees(b.total + b.discount)),
          b.discount > 0 ? kv(b.priceNote || 'Discount', `− ${rupees(b.discount)}`) : null,
          kv('Total', rupees(b.total), 'total'),
          kv('Advance', rupees(b.advance)),
          kv('Paid', rupees(b.paid)),
          b.status !== 'cancelled' && b.status !== 'expired' ? kv('Balance due', rupees(b.due), b.due > 0 ? 'due' : '') : null,
          b.notes ? kv('Notes', b.notes) : null,
          b.cancelReason ? kv('Cancel reason', b.cancelReason) : null,
          b.rescheduleCount ? kv('Rescheduled', `${b.rescheduleCount} time${b.rescheduleCount === 1 ? '' : 's'}`) : null,
        ),
      ),
    );

    // actions
    const buttons = [];
    if (can.recordPayment) buttons.push(h('button', { class: 'btn success wide', type: 'button', onclick: () => recordPaymentSheet(b).then(after) }, icon('rupee', 'sm'), `Record payment${b.due ? ` · ${rupees(b.due)} due` : ''}`));
    if (can.complete)
      buttons.push(
        h(
          'button',
          {
            class: 'btn secondary',
            type: 'button',
            onclick: (e) => markCompleted(b, e.currentTarget).then(after),
          },
          icon('check', 'sm'),
          'Completed',
        ),
      );
    if (can.reschedule) buttons.push(h('button', { class: 'btn secondary', type: 'button', onclick: () => rescheduleSheet(b).then(after) }, icon('reschedule', 'sm'), 'Reschedule'));
    if (can.refund && b.paymentStatus !== 'refunded') buttons.push(h('button', { class: 'btn wide', type: 'button', onclick: () => refundSheet(b).then(after) }, icon('refund', 'sm'), 'Record refund'));
    if (can.cancel) buttons.push(h('button', { class: 'btn danger', type: 'button', onclick: () => cancelSheet(b).then(after) }, icon('ban', 'sm'), 'Cancel'));
    const halves = buttons.filter((b) => !b.classList.contains('wide'));
    if (halves.length % 2 === 1) halves[halves.length - 1].classList.add('wide');
    if (buttons.length) sections.push(h('div', { class: 'actions' }, buttons));

    const done = payments.filter((p) => p.status !== 'pending');
    if (done.length) {
      sections.push(
        h(
          'section',
          { class: 'section' },
          h('div', { class: 'section-head' }, h('h2', null, 'Payments')),
          h(
            'div',
            { class: 'list' },
            done.map((p) =>
              h(
                'div',
                { class: 'row' },
                h(
                  'div',
                  { class: 'grow' },
                  h('div', { class: 'title' }, `${p.kind === 'refund' ? 'Refund' : p.kind === 'balance' ? 'Balance' : 'Advance'} · ${METHOD_LABEL[p.method] ?? p.method}`),
                  h('div', { class: 'meta' }, [stamp(p.verified_at ?? p.created_at), p.reference ? `Ref ${p.reference}` : '', p.reject_reason].filter(Boolean).join(' · ')),
                ),
                h(
                  'div',
                  { class: 'end' },
                  h('span', { class: 'money' }, `${p.kind === 'refund' ? '− ' : ''}${rupees(p.amount)}`),
                  h('span', { class: `pill ${p.status === 'verified' ? 'green' : 'red'}` }, p.status === 'verified' ? (p.kind === 'refund' ? 'Paid out' : 'Received') : 'Rejected'),
                ),
              ),
            ),
          ),
        ),
      );
    }

    if (activity.length) {
      sections.push(
        h(
          'section',
          { class: 'section' },
          h('div', { class: 'section-head' }, h('h2', null, 'History')),
          h(
            'div',
            { class: 'card pad' },
            h(
              'ol',
              { class: 'timeline' },
              activity.map((a) =>
                h(
                  'li',
                  null,
                  h('div', null, ACTION_TEXT[a.action] ?? a.action.replace(/_/g, ' '), detailText(a) ? h('span', { class: 'muted' }, ` · ${detailText(a)}`) : null),
                  h('div', { class: 'when' }, `${ACTOR[a.actor] ?? a.actor} · ${ago(a.created_at)}`),
                ),
              ),
            ),
          ),
        ),
      );
    }

    main.replaceChildren(...sections);
  }

  ctx.onRefresh(load);
  load();
}

function kv(k, v, cls = '') {
  return h('div', { class: cls }, h('dt', { class: 'k' }, k), h('dd', { class: 'v' }, v));
}

/** A WhatsApp payment waiting for the owner to check. Used here and on the Payments tab. */
export function pendingCard(p, after, { showBooking = false } = {}) {
  const thumb = p.hasProof
    ? h(
        'button',
        { class: 'proof-thumb', type: 'button', 'aria-label': 'View payment screenshot', onclick: () => viewImage(`/api/payments/${p.id}/proof`, 'Payment screenshot') },
        h('img', { src: `/api/payments/${p.id}/proof`, alt: '', loading: 'lazy' }),
      )
    : h('div', { class: 'proof-thumb', 'aria-hidden': 'true' }, icon('image'));
  const verify = h(
    'button',
    {
      class: 'btn success sm',
      type: 'button',
      onclick: (e) => verifyPayment(p, e.currentTarget).then(after),
    },
    icon('check', 'sm'),
    'Verify',
  );
  const reject = h('button', { class: 'btn danger sm', type: 'button', onclick: () => rejectPaymentSheet(p).then(after) }, 'Reject');
  return h(
    'article',
    { class: 'pay-card' },
    h(
      'div',
      { class: 'proof' },
      thumb,
      h(
        'div',
        { class: 'grow' },
        h('div', { class: 'amt' }, rupees(p.amount)),
        showBooking
          ? h('a', { href: `#/bookings/${p.booking_id}`, class: 'small' }, `${p.contact_name} · ${p.code}`)
          : h('div', { class: 'small muted' }, `${p.kind === 'balance' ? 'Balance' : 'Advance'} sent on WhatsApp`),
        showBooking ? h('div', { class: 'small muted' }, `${dayLabel(p.date)}, ${fmtRange(p.start_minute, p.end_minute)}`) : null,
        h('div', { class: 'ref' }, p.reference ? `UTR ${p.reference}` : p.hasProof ? 'Screenshot attached' : 'No reference given', ` · ${ago(p.created_at)}`),
      ),
    ),
    h('p', { class: 'small muted' }, `Check your UPI app for ${rupees(p.amount)}${p.reference ? ` with UTR ${p.reference}` : ''} before verifying.`),
    h('div', { class: 'btn-row' }, reject, verify),
  );
}
