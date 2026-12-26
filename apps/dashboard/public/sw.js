// Keeps the phone page shell available when the network is slow. It never keeps another site's responses, a write, or anything with a person's data.
const SHELL = 'aot-shell-v1';
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['./?m=1', './manifest.webmanifest', './icon-192.png']).catch(() => undefined))); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok && (u.pathname.includes('/assets/') || u.search === '?m=1')) { const copy = r.clone(); void caches.open(SHELL).then((c) => c.put(e.request, copy)); } return r; }).catch(() => caches.match(e.request).then((m) => m ?? Response.error())));
});
// A notification from the person's own computer: a title and one line. It is always shown (iPhone requires it), and a tap opens the phone page.
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json() ?? {}; } catch { /* unreadable: the default text is shown */ }
  const title = typeof m.title === 'string' && m.title ? m.title.slice(0, 80) : 'AgentOnTrack';
  const body = typeof m.body === 'string' ? m.body.slice(0, 200) : 'Open to see what changed.';
  e.waitUntil(self.registration.showNotification(title, { body, icon: './icon-192.png' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const scope = self.registration.scope;
  const phone = (url) => url.startsWith(scope) && new URL(url).searchParams.get('m') === '1';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => {
    const open = all.find((c) => phone(c.url));
    return open ? open.focus() : self.clients.openWindow(new URL('./?m=1', scope).href);
  }));
});
