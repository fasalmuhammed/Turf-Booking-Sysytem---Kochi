import { connectEvents, disconnectEvents, get, handleUnauthorized, onEvent, setCsrf } from './api.js';
import { clear, h, icon } from './ui.js';
import { state } from './state.js';
import * as home from './screens/home.js';
import * as bookings from './screens/bookings.js';
import * as booking from './screens/booking.js';
import * as newBooking from './screens/new-booking.js';
import * as slots from './screens/slots.js';
import * as payments from './screens/payments.js';
import * as settings from './screens/settings.js';
import * as notifications from './screens/notifications.js';
import * as login from './screens/login.js';

const ROUTES = [
  ['home', home, 'home'],
  ['bookings', bookings, 'bookings'],
  ['bookings/:id', booking, 'bookings'],
  ['new', newBooking, 'bookings'],
  ['slots', slots, 'slots'],
  ['payments', payments, 'payments'],
  ['settings', settings, 'settings'],
  ['settings/:section', settings, 'settings'],
  ['notifications', notifications, 'home'],
];

const TABS = [
  ['home', 'Home', 'home'],
  ['bookings', 'Bookings', 'list'],
  ['slots', 'Slots', 'grid'],
  ['payments', 'Payments', 'wallet'],
  ['settings', 'Settings', 'settings'],
];

const root = document.getElementById('app');
let screenEl;
let tabbar;
let current = null; // { refresh, cleanup, token }
let token = 0;

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '') || 'home';
  const [path, qs = ''] = raw.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs));
  const parts = path.split('/').filter(Boolean);
  for (const [pattern, mod, tab] of ROUTES) {
    const pp = pattern.split('/');
    if (pp.length !== parts.length) continue;
    const params = {};
    if (pp.every((seg, i) => (seg.startsWith(':') ? ((params[seg.slice(1)] = decodeURIComponent(parts[i])), true) : seg === parts[i]))) {
      return { mod, tab, params, query, path };
    }
  }
  return { mod: home, tab: 'home', params: {}, query: {}, path: 'home' };
}

export function go(path, { replace = false } = {}) {
  const target = `#/${path.replace(/^#?\/?/, '')}`;
  if (location.hash === target) return render();
  if (replace) {
    history.replaceState(null, '', target);
    render();
  } else location.hash = target;
}

function buildTabbar() {
  tabbar = h(
    'nav',
    { class: 'tabbar', 'aria-label': 'Main' },
    h(
      'div',
      { class: 'tabbar-inner' },
      TABS.map(([id, label, ic]) => h('a', { class: 'tab', href: `#/${id}`, dataset: { tab: id } }, icon(ic), h('span', null, label), id === 'payments' ? h('i', { class: 'dot', hidden: true }) : null)),
    ),
  );
  return tabbar;
}

function updateTabs(active) {
  for (const a of tabbar.querySelectorAll('.tab')) {
    if (a.dataset.tab === active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const dot = tabbar.querySelector('.dot');
  if (dot) dot.hidden = !(state.pendingPayments > 0);
}

export function updateBadges() {
  if (tabbar) updateTabs(tabbar.querySelector('[aria-current]')?.dataset.tab);
  for (const b of document.querySelectorAll('[data-unread]')) {
    b.textContent = state.unread > 9 ? '9+' : String(state.unread);
    b.hidden = !state.unread;
  }
}

function render() {
  if (!state.me) return;
  current?.cleanup?.();
  const route = parseHash();
  const my = ++token;
  clear(screenEl);
  window.scrollTo(0, 0);
  updateTabs(route.tab);
  const ctx = {
    params: route.params,
    query: route.query,
    path: route.path,
    root: screenEl,
    alive: () => my === token,
    onRefresh(fn) {
      if (my === token) current.refresh = fn;
    },
    onCleanup(fn) {
      if (my === token) current.cleanup = fn;
    },
  };
  current = { refresh: null, cleanup: null };
  route.mod.render(ctx);
}

/* ------------------------------------------------------------ live data */

let refreshTimer;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    // never pull the rug from under an open form or sheet
    if (document.querySelector('dialog[open]') || document.activeElement?.matches?.('input, textarea, select')) return scheduleRefresh();
    current?.refresh?.();
  }, 350);
}

async function refreshMe() {
  try {
    const me = await get('/me');
    applyMe(me);
  } catch {
    /* offline: keep the last state */
  }
}

function applyMe(me) {
  state.me = me;
  state.unread = me.unread;
  setCsrf(me.csrf);
  updateBadges();
}

/* ------------------------------------------------------------------ boot */

function showLogin() {
  disconnectEvents();
  state.me = null;
  clear(root);
  root.className = 'app no-tabs';
  login.render(root, async () => {
    await start();
  });
}

async function start() {
  let me;
  try {
    me = await get('/me');
  } catch (err) {
    if (err.status === 401) return showLogin();
    clear(root);
    root.append(
      h(
        'div',
        { class: 'err-box' },
        h('div', { class: 'empty' }, h('div', { class: 'ic' }, icon('alert')), h('h3', null, "Can't reach Cloudex"), h('p', null, err.message)),
        h('button', { class: 'btn', type: 'button', onclick: () => start() }, 'Try again'),
      ),
    );
    return;
  }
  applyMe(me);
  document.title = `${me.tenant.name} · Cloudex`;
  clear(root);
  root.className = 'app';
  screenEl = h('div', { id: 'screen' });
  root.append(screenEl, buildTabbar());
  connectEvents();
  render();
  pollPending();
}

async function pollPending() {
  try {
    const home = await get('/home');
    state.pendingPayments = home.pendingPayments;
    updateBadges();
  } catch {
    /* ignore */
  }
}

handleUnauthorized(() => {
  if (state.me) showLogin();
});

onEvent((e) => {
  if (e.kind === 'notification' || e.kind === 'booking' || e.kind === 'payment') refreshMe();
  if (e.kind === 'payment' || e.kind === 'booking') pollPending();
  scheduleRefresh();
});

window.addEventListener('hashchange', render);

// the New booking button shrinks to an icon once the list scrolls under it
let scrolled = false;
window.addEventListener(
  'scroll',
  () => {
    const now = window.scrollY > 60;
    if (now !== scrolled) document.body.classList.toggle('scrolled', (scrolled = now));
  },
  { passive: true },
);

function offlineBanner() {
  let bar = document.querySelector('.offline');
  if (navigator.onLine) {
    bar?.remove();
    return;
  }
  if (!bar) document.body.prepend(h('div', { class: 'offline', role: 'status' }, "You're offline. Showing the last data loaded."));
}
window.addEventListener('online', () => {
  offlineBanner();
  refreshMe();
  current?.refresh?.();
});
window.addEventListener('offline', offlineBanner);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.me) {
    refreshMe();
    current?.refresh?.();
  }
});

state.signOut = showLogin;
state.go = go;
state.refreshMe = refreshMe;

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => undefined);
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'open' && e.data.url) location.hash = e.data.url.split('#')[1] ?? '#/home';
  });
}

offlineBanner();
start();
