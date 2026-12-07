import { get, post } from '../api.js';
import { topbar } from '../components.js';
import { state } from '../state.js';
import { ago, empty, errorBox, h, icon, skeleton } from '../ui.js';

const LOOK = {
  new_booking: ['calendar', ''],
  confirmed: ['checkCircle', 'green'],
  payment_submitted: ['wallet', 'amber'],
  cancelled: ['ban', 'red'],
  rescheduled: ['reschedule', ''],
  contact_request: ['phone', 'amber'],
  refund_due: ['refund', 'red'],
};

export function render(ctx) {
  const main = h('main', { class: 'screen' }, skeleton('list', 5));
  ctx.root.append(topbar({ title: 'Notifications', back: '#/home' }), main);

  async function load() {
    try {
      const { notifications } = await get('/notifications');
      if (!ctx.alive()) return;
      main.replaceChildren(
        notifications.length
          ? h(
              'div',
              { class: 'list' },
              notifications.map((n) => {
                const [ic, tone] = LOOK[n.type] ?? ['bell', ''];
                const inner = [
                  h('span', { class: ['ic', tone] }, icon(ic)),
                  h('span', { class: 'grow' }, h('span', { class: 'title' }, n.title), h('span', { class: 'body' }, n.body), h('span', { class: 'meta' }, ago(n.created_at))),
                  h('span', { class: 'dotmark', 'aria-label': n.read_at ? undefined : 'Unread' }),
                ];
                return n.booking_id ? h('a', { class: ['row', 'notif', n.read_at && 'read'], href: `#/bookings/${n.booking_id}` }, inner) : h('div', { class: ['row', 'notif', n.read_at && 'read'] }, inner);
              }),
            )
          : empty('bell', 'No notifications yet', 'New bookings, payments and cancellations show up here.'),
      );
      if (notifications.some((n) => !n.read_at)) {
        await post('/notifications/read').catch(() => undefined);
        state.refreshMe();
      }
    } catch (err) {
      if (ctx.alive()) main.replaceChildren(errorBox(err, load));
    }
  }
  ctx.onRefresh(load);
  load();
}
