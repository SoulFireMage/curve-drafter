// The service worker: keeps a complete copy of the app so it opens without a connection. The build fills in the first
// two lines (see vite.config.ts). Plain JavaScript, because it is published as it stands.
const VERSION = '__VERSION__';
const FILES = __FILES__; // [path, fingerprint]

const HOME = new URL('./', self.location).href;
// Other apps, and perhaps other copies of this one, share the domain, so only ever touch caches with this name and path.
const PREFIX = `curve-drafter:${new URL(HOME).pathname}:`;
const CACHE = PREFIX + VERSION;

self.addEventListener('install', (e) => {
  // All or nothing. The fingerprints stop files from two versions being mixed while a new one is still being published.
  e.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        FILES.map(async ([path, integrity]) => {
          const url = new URL(path, HOME).href;
          const response = await fetch(url, { integrity, cache: 'no-cache' });
          if (!response.ok) throw new Error(`${path}: ${response.status}`);
          await cache.put(url, response);
        }),
      ),
    ),
  );
});

// A new version waits until the page asks for it, so nothing changes in the middle of a drawing.
self.addEventListener('message', (e) => {
  if (e.data === 'use-new-version') e.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((names) => Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n)))),
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  url.search = '';
  url.hash = '';
  const wanted = url.href === `${HOME}index.html` ? HOME : url.href;
  if (!FILES.some(([path]) => new URL(path, HOME).href === wanted)) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(wanted)) ?? fetch(e.request)));
});
