/*
 * WarmRoute service worker: makes the app installable and lets a volunteer reopen it with no
 * signal. Network first, so a deploy shows up at once; the last copy is used only when offline.
 * Built files under /assets/ have a hash in their name and never change, so a saved copy is final.
 * API calls, map tiles and photo URLs (other origins) are never cached here.
 */
const CACHE = 'warmroute-shell-v3';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './manifest.webmanifest', './icon-192.png'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const save = (res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  };
  if (new URL(req.url).pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then(save)));
    return;
  }
  event.respondWith(
    fetch(req)
      .then(save)
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match(new URL(req.url).pathname.endsWith('/lite.html') ? './lite.html' : './', { ignoreSearch: true }) : Response.error()))),
  );
});
