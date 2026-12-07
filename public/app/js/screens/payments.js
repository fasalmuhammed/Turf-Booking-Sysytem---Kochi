import { recordPaymentSheet, refundSheet } from '../actions.js';
import { get } from '../api.js';
import { bellButton, topbar } from '../components.js';
import { state } from '../state.js';
import { dayLabel, empty, errorBox, fmtRange, h, icon, METHOD_LABEL, rupees, skeleton, stamp } from '../ui.js';
import { pendingCard } from './booking.js';

export function render(ctx) {
  const header = topbar({ title: 'Payments', right: bellButton() });
  const main = h('main', { class: 'screen' }, skeleton('stats'), skeleton('list', 3));
  ctx.root.append(header, main);

  const after = (b) => {
    if (b) load();
  };

  async function load() {
    try {
      const data = await get('/payments');
      if (!ctx.alive()) return;
      state.pendingPayments = data.pending.length;
      main.replaceChildren(...draw(data));
    } catch (err) {
      if (ctx.alive()) main.replaceChildren(errorBox(err, load));
    }
  }

  function draw({ overview: o, pending, outstanding, refunds, history }) {
    const out = [];
    out.push(
      h(
        'div',
        { class: 'stat-grid' },
        stat('rupee', 'Collected today', rupees(o.todayCollections), 'Verified, after refunds'),
        stat('clock', 'Advances pending', rupees(o.pendingAdvances.amount), `${o.pendingAdvances.count} booking${o.pendingAdvances.count === 1 ? '' : 's'} waiting`),
        stat('wallet', 'Balances to collect', rupees(o.outstandingBalances.amount), `${o.outstandingBalances.count} booking${o.outstandingBalances.count === 1 ? '' : 's'}`),
        stat('refund', 'Refunds due', rupees(o.refundsDue.amount), `${o.refundsDue.count} to pay back`, o.refundsDue.count > 0),
      ),
    );

    out.push(
      section(
        `To verify${pending.length ? ` (${pending.length})` : ''}`,
        pending.length
          ? h('div', { class: 'stack' }, pending.map((p) => pendingCard(p, after, { showBooking: true })))
          : h('div', { class: 'card' }, empty('checkCircle', 'Nothing to verify', 'When a customer sends a UPI screenshot or UTR on WhatsApp, it lands here for you to check.')),
      ),
    );

    if (refunds.length) {
      out.push(
        section(
          'Refunds due',
          h(
            'div',
            { class: 'list' },
            refunds.map((b) =>
              h(
                'div',
                { class: 'row' },
                h('a', { class: 'grow', href: `#/bookings/${b.id}` }, h('div', { class: 'title' }, b.name), h('div', { class: 'meta' }, `${b.code} · ${b.cancelReason || 'Cancelled'}`)),
                h('div', { class: 'end' }, h('span', { class: 'money' }, rupees(b.refundDue)), h('button', { class: 'btn sm secondary', type: 'button', onclick: () => refundSheet(b).then(after) }, 'Mark refunded')),
              ),
            ),
          ),
        ),
      );
    }

    out.push(
      section(
        'Balances to collect',
        outstanding.length
          ? h(
              'div',
              { class: 'list' },
              outstanding.map((b) =>
                h(
                  'div',
                  { class: 'row' },
                  h('a', { class: 'grow', href: `#/bookings/${b.id}` }, h('div', { class: 'title' }, b.name), h('div', { class: 'meta' }, `${dayLabel(b.date)}, ${fmtRange(b.start, b.end)} · ${b.code}`)),
                  h('div', { class: 'end' }, h('span', { class: 'money' }, h('b', null, rupees(b.due))), h('button', { class: 'btn sm secondary', type: 'button', onclick: () => recordPaymentSheet(b).then(after) }, 'Record')),
                ),
              ),
            )
          : h('div', { class: 'card pad' }, h('p', { class: 'muted' }, 'Every confirmed booking is fully paid.')),
      ),
    );

    out.push(
      section(
        'History',
        history.length
          ? h(
              'div',
              { class: 'list' },
              history.map((p) => {
                const refund = p.kind === 'refund';
                const rejected = p.status === 'rejected';
                return h(
                  'a',
                  { class: 'row', href: `#/bookings/${p.booking_id}` },
                  h(
                    'div',
                    { class: 'grow' },
                    h('div', { class: 'title' }, p.contact_name || p.code),
                    h('div', { class: 'meta' }, [`${refund ? 'Refund' : p.kind === 'balance' ? 'Balance' : 'Advance'} · ${METHOD_LABEL[p.method] ?? p.method}`, p.code, stamp(p.verified_at ?? p.created_at)].join(' · ')),
                    rejected && p.reject_reason ? h('div', { class: 'meta' }, `Rejected: ${p.reject_reason}`) : null,
                  ),
                  h(
                    'div',
                    { class: 'end' },
                    h('span', { class: 'money' }, `${refund ? '− ' : rejected ? '' : '+ '}${rupees(p.amount)}`),
                    rejected ? h('span', { class: 'pill red' }, 'Rejected') : refund ? h('span', { class: 'pill grey' }, 'Paid out') : h('span', { class: 'pill green' }, 'Received'),
                  ),
                );
              }),
            )
          : h('div', { class: 'card' }, empty('wallet', 'No payments yet', 'Verified and recorded payments will be listed here.')),
      ),
    );
    return out;
  }

  ctx.onRefresh(load);
  load();
}

function section(title, body) {
  return h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, title)), body);
}

function stat(ic, label, value, hint, attn = false) {
  return h('div', { class: ['stat', attn && 'attn'] }, h('span', { class: 'label' }, icon(ic), label), h('span', { class: 'value' }, value), hint ? h('span', { class: 'hint' }, hint) : null);
}
