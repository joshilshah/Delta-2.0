// Delta service worker: makes the site installable as an app ("Add to Home screen" / "Install app" in Chrome).
// Deliberately small: pages always come from the network so riders never see a stale app; only if the phone is
// offline does it fall back to the last saved app shell. API calls and map tiles are never touched.
const SHELL = 'delta-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/index.html'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode !== 'navigate') return; // everything else: the browser's normal handling
  event.respondWith(
    fetch(request)
      .then((res) => {
        const copy = res.clone();
        caches.open(SHELL).then((c) => c.put('/index.html', copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match('/index.html')),
  );
});
