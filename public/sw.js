// Keeps a copy of the app on the phone so it opens at once, even while the free server is asleep.
const VERSION = '__VERSION__';
const CACHE = `avalon-${VERSION}`;
const FILES = ['style.css', 'client.js', 'socket.io.js', 'jost.woff2', 'barlow-condensed.woff2'].map((f) => `/a/${VERSION}/${f}`);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', ...FILES])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function openPage(request) {
  const saved = await caches.match('/');
  const fresh = fetch(request).then((res) => {
    // While the server wakes, the host answers with its own holding page. Ignore that one.
    if (!res.ok || !res.headers.get('X-Avalon')) throw new Error('not our page');
    return res;
  });
  if (!saved) return fetch(request);
  fresh.catch(() => {});
  const slow = new Promise((resolve) => setTimeout(resolve, 2000, saved));
  return Promise.race([fresh.catch(() => saved), slow]);
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  if (event.request.mode === 'navigate' && url.pathname === '/') event.respondWith(openPage(event.request));
  else if (url.pathname.startsWith('/a/')) {
    event.respondWith(caches.match(event.request).then((hit) => hit || fetch(event.request)));
  }
});
