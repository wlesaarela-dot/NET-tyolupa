// LOCKOUT service worker: sovelluskuoren välimuisti ja push-ilmoitukset
const CACHE = 'tyolupa-v6';
// Kaikki polut suhteessa service workerin sijaintiin, jotta sovellus toimii myös alipolussa (esim. /NET/)
const BASE = new URL('./', self.location).pathname;
const SHELL = ['', 'index.html', 'app.js', 'styles.css', 'icon.svg', 'manifest.webmanifest'].map((p) => BASE + p);
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// API-kutsut aina verkosta; sovelluskuori verkosta ensin, välimuistista jos yhteys puuttuu
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith(BASE + 'api/') || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then((r) => r || caches.match(BASE + 'index.html'))));
});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: 'LOCKOUT', body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'LOCKOUT', {
    body: d.body || '', icon: BASE + 'icon-192.png', badge: BASE + 'icon-192.png', tag: d.link || undefined,
    requireInteraction: d.level === 'danger', renotify: d.level === 'danger', vibrate: d.level === 'danger' ? [500, 150, 500, 150, 500, 150, 500] : [100],
    data: { link: d.link || '#/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = BASE + (e.notification.data?.link || '#/');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if ('focus' in c) { c.navigate(target); return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
