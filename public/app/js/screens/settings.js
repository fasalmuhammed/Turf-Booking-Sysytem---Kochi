import { del, get, post, put } from '../api.js';
import { topbar } from '../components.js';
import { pushStatus, subscribePush, unsubscribePush } from '../push.js';
import { state } from '../state.js';
import { busy, confirmSheet, errorBox, field, h, icon, skeleton, sw, timeOptions, toast, toggleRow } from '../ui.js';

const SECTIONS = {
  business: { title: 'Business details', icon: 'store', tone: '', desc: 'Name, phone, location' },
  booking: { title: 'Booking rules', icon: 'calendar', tone: '', desc: 'Hours, prices, advance, cancellations' },
  payment: { title: 'Payment settings', icon: 'qr', tone: '', desc: 'UPI ID and QR code' },
  notifications: { title: 'Notifications', icon: 'bell', tone: '', desc: 'Alerts and reminders' },
  account: { title: 'Account', icon: 'user', tone: '', desc: 'Password, sign out' },
};

export function render(ctx) {
  const section = ctx.params.section;
  if (section && SECTIONS[section]) return renderSection(ctx, section);
  return renderIndex(ctx);
}

/* ---------------------------------------------------------------- index */

function renderIndex(ctx) {
  const me = state.me;
  ctx.root.append(
    topbar({ title: 'Settings', sub: me.tenant.name }),
    h(
      'main',
      { class: 'screen' },
      group(
        'Your turf',
        ['business', 'booking', 'payment'].map((k) => setRow(k)),
      ),
      group(
        'App',
        ['notifications', 'account'].map((k) => setRow(k)),
      ),
      h(
        'div',
        { class: 'card pad' },
        h(
          'dl',
          { class: 'kv' },
          h('div', null, h('dt', { class: 'k' }, 'WhatsApp'), h('dd', { class: 'v' }, me.whatsappMode === 'cloud' ? 'Connected' : 'Simulator (test mode)')),
          h('div', null, h('dt', { class: 'k' }, 'Signed in as'), h('dd', { class: 'v' }, me.owner.name || me.owner.username)),
        ),
        me.whatsappMode !== 'cloud' ? h('a', { class: 'btn secondary block', href: '/app/simulator.html', target: '_blank', rel: 'noopener' }, icon('chat', 'sm'), 'Open WhatsApp simulator') : null,
      ),
      h('p', { class: 'muted small' }, 'Cloudex · Customers book through WhatsApp. You run everything from here.'),
    ),
  );
}

function group(title, rows) {
  return h('section', { class: 'settings-group' }, h('h2', null, title), h('div', { class: 'list' }, rows));
}

function setRow(key) {
  const s = SECTIONS[key];
  return h(
    'a',
    { class: 'row set-row', href: `#/settings/${key}` },
    h('span', { class: ['ic', s.tone] }, icon(s.icon)),
    h('span', { class: 'grow' }, h('span', { class: 'title' }, s.title), h('span', { class: 'meta' }, s.desc)),
    icon('chev', 'sm chev'),
  );
}

/* ------------------------------------------------------------- sections */

function renderSection(ctx, key) {
  const meta = SECTIONS[key];
  const main = h('main', { class: 'screen' }, skeleton('list', 4));
  ctx.root.append(topbar({ title: meta.title, back: '#/settings' }), main);
  if (key === 'account') {
    main.replaceChildren(...accountSection());
    return;
  }
  get('/settings')
    .then(({ settings }) => {
      if (!ctx.alive()) return;
      const builders = { business: businessForm, booking: bookingForm, payment: paymentForm, notifications: notificationsForm };
      main.replaceChildren(...builders[key](settings, ctx));
    })
    .catch((err) => main.replaceChildren(errorBox(err, () => state.go(`settings/${key}`))));
}

/** A form that PUTs only the fields it owns. */
function settingsForm(cards, collect, { submitLabel = 'Save changes' } = {}) {
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const submit = h('button', { class: 'btn block', type: 'submit' }, submitLabel);
  return h(
    'form',
    {
      class: 'form',
      novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        error.hidden = true;
        busy(submit, async () => {
          try {
            await put('/settings', collect());
            toast('Saved');
            state.refreshMe();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
            error.scrollIntoView({ block: 'center' });
          }
        });
      },
    },
    cards,
    error,
    h('div', { class: 'savebar' }, submit),
  );
}

const text = (value, attrs = {}) => h('input', { type: 'text', value, ...attrs });
const num = (value, attrs = {}) => h('input', { type: 'number', inputmode: 'numeric', value, ...attrs });
/** A select over fixed choices that never silently drops the stored value. */
function choice(values, current, label) {
  const cur = Number(current);
  const all = values.includes(cur) ? values : [...values, cur].sort((a, b) => a - b);
  return h(
    'select',
    null,
    all.map((v) => h('option', { value: String(v), selected: v === cur }, label(v))),
  );
}

const money = (input) => h('div', { class: 'prefix' }, h('span', null, '₹'), input);

function businessForm(s) {
  const turf = text(s.turf_name, { maxlength: '60', required: true });
  const owner = text(s.owner_name, { maxlength: '60' });
  const phone = h('input', { type: 'tel', inputmode: 'tel', value: s.business_phone ? s.business_phone.replace(/^91/, '') : '', maxlength: '16', placeholder: '98765 43210' });
  const location = text(s.turf_location, { maxlength: '200', placeholder: 'Area, city' });
  const maps = h('input', { type: 'url', value: s.maps_link, placeholder: 'https://maps.app.goo.gl/…', inputmode: 'url' });
  return [
    settingsForm(
      h(
        'section',
        { class: 'form-card' },
        field('Turf name', turf, 'Shown to customers on WhatsApp.'),
        field('Owner name', owner),
        field('Business phone', h('div', { class: 'prefix phone' }, h('span', null, '+91'), phone), 'Customers see this under “Contact owner”.'),
        field('Location', location),
        field('Google Maps link', maps),
      ),
      () => ({ turf_name: turf.value, owner_name: owner.value, business_phone: phone.value, turf_location: location.value, maps_link: maps.value }),
    ),
  ];
}

function bookingForm(s) {
  const open = h('select', null, timeOptions(Number(s.open_time) % 1440));
  const close = h('select', null, timeOptions(Number(s.close_time) % 1440));
  const slot = choice([30, 60, 90, 120], s.slot_minutes, (m) => m === 30 ? '30 minutes' : `${m / 60} hour${m === 60 ? '' : 's'}`);
  const base = num(s.base_price, { min: '0' });
  const peakOn = sw(s.peak_enabled === 'true');
  const peakStart = h('select', null, timeOptions(Number(s.peak_start) % 1440));
  const peakEnd = h('select', null, timeOptions(Number(s.peak_end) % 1440));
  const peakPrice = num(s.peak_price, { min: '0' });
  const ebOn = sw(s.early_bird_enabled === 'true');
  const ebStart = h('select', null, timeOptions(Number(s.early_bird_start) % 1440));
  const ebEnd = h('select', null, timeOptions(Number(s.early_bird_end) % 1440));
  const ebPrice = num(s.early_bird_price, { min: '0' });
  const advance = num(s.advance_amount, { min: '0' });
  const hold = choice([5, 10, 15, 20, 30], s.hold_minutes, (m) => `${m} minutes`);
  const windowDays = choice([3, 7, 14, 30], s.booking_window_days, (d) => `${d} days ahead`);
  const maxSlots = choice([1, 2, 3, 4, 6], s.max_slots_per_booking, (n) => `${n} slot${n === 1 ? '' : 's'}`);
  const lead = choice([0, 10, 30, 60, 120], s.min_lead_minutes, (m) => m === 0 ? 'No minimum' : m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? '' : 's'}`);
  const cancelOn = sw(s.allow_customer_cancel === 'true');
  const cancelCut = num(s.cancel_cutoff_hours, { min: '0', max: '168' });
  const refundOn = sw(s.refund_on_cancel === 'true');
  const reschOn = sw(s.allow_reschedule === 'true');
  const reschCut = num(s.reschedule_cutoff_hours, { min: '0', max: '168' });
  const reschMax = num(s.max_reschedules, { min: '0', max: '5' });

  // keep the dependent fields out of the way when a feature is off
  const peakFields = h('div', { class: 'two' }, field('From', peakStart), field('To', peakEnd));
  const peakPriceField = field('Peak price per hour', money(peakPrice));
  const ebFields = h('div', { class: 'two' }, field('From', ebStart), field('To', ebEnd));
  const ebPriceField = field('Early-bird price per hour', money(ebPrice));
  const sync = () => {
    peakFields.hidden = peakPriceField.hidden = !peakOn.checked;
    ebFields.hidden = ebPriceField.hidden = !ebOn.checked;
  };
  peakOn.addEventListener('change', sync);
  ebOn.addEventListener('change', sync);
  sync();

  return [
    settingsForm(
      [
        h(
          'section',
          { class: 'form-card' },
          h('h2', null, 'Opening hours'),
          h('div', { class: 'two' }, field('Opens', open), field('Closes', close)),
          h('p', { class: 'muted small' }, 'A closing time earlier than opening means the turf stays open past midnight.'),
          field('Slot length', slot),
        ),
        h('section', { class: 'form-card' }, h('h2', null, 'Pricing'), field('Price per hour', money(base)), toggleRow('Peak hours price', 'Charge more in busy hours', peakOn), peakFields, peakPriceField, toggleRow('Early-bird price', 'Discount for early slots', ebOn), ebFields, ebPriceField),
        h(
          'section',
          { class: 'form-card' },
          h('h2', null, 'Booking on WhatsApp'),
          field('Advance to confirm', money(advance), 'Per booking. Set 0 to confirm without an advance.'),
          field('Hold slot while customer pays', hold, 'Unpaid holds are released automatically.'),
          field('How far ahead customers can book', windowDays),
          field('Most slots in one booking', maxSlots),
          field('Minimum notice before a slot starts', lead),
        ),
        h(
          'section',
          { class: 'form-card' },
          h('h2', null, 'Cancel and reschedule'),
          toggleRow('Customers can cancel', 'From “My Bookings” on WhatsApp', cancelOn),
          field('Up to (hours before start)', cancelCut),
          toggleRow('Refund the advance on cancel', 'Marks a refund as due when they cancel in time', refundOn),
          toggleRow('Customers can reschedule', null, reschOn),
          h('div', { class: 'two' }, field('Up to (hours before)', reschCut), field('Times allowed', reschMax)),
        ),
      ],
      () => ({
        open_time: Number(open.value),
        close_time: Number(close.value),
        slot_minutes: Number(slot.value),
        base_price: Number(base.value),
        peak_enabled: peakOn.checked,
        peak_start: Number(peakStart.value),
        peak_end: Number(peakEnd.value),
        peak_price: Number(peakPrice.value),
        early_bird_enabled: ebOn.checked,
        early_bird_start: Number(ebStart.value),
        early_bird_end: Number(ebEnd.value),
        early_bird_price: Number(ebPrice.value),
        advance_amount: Number(advance.value),
        hold_minutes: Number(hold.value),
        booking_window_days: Number(windowDays.value),
        max_slots_per_booking: Number(maxSlots.value),
        min_lead_minutes: Number(lead.value),
        allow_customer_cancel: cancelOn.checked,
        cancel_cutoff_hours: Number(cancelCut.value),
        refund_on_cancel: refundOn.checked,
        allow_reschedule: reschOn.checked,
        reschedule_cutoff_hours: Number(reschCut.value),
        max_reschedules: Number(reschMax.value),
      }),
    ),
  ];
}

function paymentForm(s) {
  const upi = text(s.upi_id, { placeholder: 'yourname@okaxis', autocapitalize: 'none', spellcheck: 'false', maxlength: '100' });
  const upiName = text(s.upi_name, { maxlength: '60', placeholder: 'Name on the bank account' });
  const qrBox = h('div', { class: 'stack' });

  function drawQr(file) {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr-only', id: 'qr-file' });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      if (!f) return;
      if (f.size > 5 * 1024 * 1024) return toast('That image is over 5 MB. Please use a smaller one.', 'err');
      const dataUrl = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.onerror = rej;
        r.readAsDataURL(f);
      });
      try {
        const out = await post('/settings/qr', { image: dataUrl });
        toast('QR code uploaded');
        drawQr(out.settings.upi_qr_file);
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    const upload = h('label', { class: 'btn secondary', for: 'qr-file' }, icon('image', 'sm'), file ? 'Replace QR image' : 'Upload QR image');
    qrBox.replaceChildren(
      file ? h('img', { class: 'qr-preview', src: `/api/settings/qr?v=${encodeURIComponent(file)}`, alt: 'Your UPI QR code' }) : h('p', { class: 'muted small' }, 'No QR uploaded. Customers still get a tap-to-pay UPI link.'),
      h(
        'div',
        { class: 'btn-row' },
        upload,
        file
          ? h(
              'button',
              {
                class: 'btn danger',
                type: 'button',
                onclick: async () => {
                  if (!(await confirmSheet({ title: 'Remove QR code?', message: 'Customers will only get the UPI link.', confirmLabel: 'Remove', tone: 'danger' }))) return;
                  try {
                    await del('/settings/qr');
                    toast('QR code removed');
                    drawQr('');
                  } catch (err) {
                    toast(err.message, 'err');
                  }
                },
              },
              'Remove',
            )
          : null,
      ),
      input,
    );
  }
  drawQr(s.upi_qr_file);

  return [
    settingsForm(
      h('section', { class: 'form-card' }, h('h2', null, 'UPI'), field('UPI ID', upi, 'Customers pay the advance to this ID. Payments are checked by you, never auto-confirmed.'), field('Account holder name', upiName)),
      () => ({ upi_id: upi.value, upi_name: upiName.value }),
    ),
    h('section', { class: 'form-card' }, h('h2', null, 'QR code'), h('p', { class: 'muted small' }, 'Optional. Sent with the payment request so customers can scan it from another phone.'), qrBox),
  ];
}

function notificationsForm(s) {
  const nb = sw(s.notify_new_booking === 'true');
  const np = sw(s.notify_payment === 'true');
  const nc = sw(s.notify_cancellation === 'true');
  const reminder = h(
    'select',
    null,
    [0, 1, 2, 3, 6, 12, 24].map((n) => h('option', { value: String(n), selected: Number(s.reminder_hours_before) === n }, n === 0 ? 'Don’t send reminders' : `${n} hour${n === 1 ? '' : 's'} before`)),
  );

  const pushCard = h('section', { class: 'form-card' });
  async function drawPush() {
    const st = await pushStatus();
    const parts = [h('h2', null, 'This phone')];
    if (st === 'unsupported') parts.push(h('p', { class: 'muted small' }, 'This browser can’t show notifications. On iPhone, add Cloudex to your Home Screen first, then open it from there.'));
    else if (st === 'denied') parts.push(h('p', { class: 'note amber' }, 'Notifications are blocked for this site. Allow them in your browser’s site settings, then come back.'));
    else if (st === 'on') {
      parts.push(
        h('p', { class: 'muted small' }, 'Notifications are on. You’ll get an alert for new bookings and payments even when the app is closed.'),
        h(
          'button',
          {
            class: 'btn secondary',
            type: 'button',
            onclick: (e) =>
              busy(e.currentTarget, async () => {
                await unsubscribePush();
                toast('Notifications turned off on this phone');
                drawPush();
              }),
          },
          'Turn off on this phone',
        ),
      );
    } else {
      parts.push(
        h('p', { class: 'muted small' }, 'Get an alert on this phone for new bookings and payments, even when the app is closed.'),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: (e) =>
              busy(e.currentTarget, async () => {
                await subscribePush(state.me.pushKey);
                toast('Notifications are on');
                drawPush();
              }),
          },
          icon('bell', 'sm'),
          'Turn on notifications',
        ),
      );
    }
    pushCard.replaceChildren(...parts);
  }
  drawPush();

  return [
    pushCard,
    settingsForm(
      [
        h('section', { class: 'form-card' }, h('h2', null, 'Alert me about'), toggleRow('New bookings', 'When a booking is confirmed or added', nb), toggleRow('Payments', 'When a customer sends payment proof', np), toggleRow('Cancellations', 'And reschedules', nc)),
        h('section', { class: 'form-card' }, h('h2', null, 'Customer reminders'), field('WhatsApp reminder', reminder, 'Sent once before each confirmed booking.')),
      ],
      () => ({ notify_new_booking: nb.checked, notify_payment: np.checked, notify_cancellation: nc.checked, reminder_hours_before: Number(reminder.value) }),
    ),
  ];
}

function accountSection() {
  const me = state.me;
  const current = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const next = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: '8' });
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const submit = h('button', { class: 'btn block', type: 'submit' }, 'Change password');
  return [
    h(
      'section',
      { class: 'card pad' },
      h(
        'dl',
        { class: 'kv' },
        h('div', null, h('dt', { class: 'k' }, 'Username'), h('dd', { class: 'v' }, me.owner.username)),
        me.owner.name ? h('div', null, h('dt', { class: 'k' }, 'Name'), h('dd', { class: 'v' }, me.owner.name)) : null,
        h('div', null, h('dt', { class: 'k' }, 'Business'), h('dd', { class: 'v' }, me.tenant.name)),
      ),
    ),
    h(
      'form',
      {
        class: 'form-card',
        onsubmit: (e) => {
          e.preventDefault();
          error.hidden = true;
          busy(submit, async () => {
            try {
              await post('/auth/password', { current: current.value, next: next.value });
              current.value = next.value = '';
              toast('Password changed. Other devices were signed out.');
            } catch (err) {
              error.textContent = err.message;
              error.hidden = false;
            }
          });
        },
      },
      h('h2', null, 'Change password'),
      field('Current password', current),
      field('New password', next, 'At least 8 characters, with letters and numbers.'),
      error,
      submit,
    ),
    h(
      'button',
      {
        class: 'btn danger block',
        type: 'button',
        onclick: async () => {
          if (!(await confirmSheet({ title: 'Sign out?', message: 'You’ll need your username and password to sign back in.', confirmLabel: 'Sign out', tone: 'danger' }))) return;
          await unsubscribePush().catch(() => undefined);
          await post('/auth/logout').catch(() => undefined);
          state.signOut();
        },
      },
      icon('logout', 'sm'),
      'Sign out',
    ),
  ];
}
