// Cloudex owner app service worker: app-shell cache + push notifications.
const CACHE = 'cloudex-shell-v1';
const SHELL = [
  '/app/',
  '/app/app.css',
  '/app/fonts/inter.woff2',
  '/app/js/main.js',
  '/app/js/api.js',
  '/app/js/ui.js',
  '/app/js/state.js',
  '/app/js/components.js',
  '/app/js/actions.js',
  '/app/js/push.js',
  '/app/js/screens/home.js',
  '/app/js/screens/bookings.js',
  '/app/js/screens/booking.js',
  '/app/js/screens/new-booking.js',
  '/app/js/screens/slots.js',
  '/app/js/screens/payments.js',
  '/app/js/screens/settings.js',
  '/app/js/screens/notifications.js',
  '/app/js/screens/login.js',
  '/app/icons/icon.svg',
  '/app/icons/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first for the shell (so updates land immediately), cache as offline fallback.
// API calls are never cached: money and slot data must always be live.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith('/app/')) return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok && SHELL.includes(url.pathname)) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then((r) => r || caches.match('/app/'))),
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Cloudex', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Cloudex';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: '/app/icons/icon-192.png',
      badge: '/app/icons/icon-192.png',
      tag: data.tag || (data.bookingId ? `booking-${data.bookingId}` : undefined),
      data: { url: data.url || (data.bookingId ? `/app/#/bookings/${data.bookingId}` : '/app/#/home') },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/app/#/home';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const win = wins.find((w) => new URL(w.url).pathname.startsWith('/app/'));
      if (win) {
        win.postMessage({ type: 'open', url });
        return win.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
