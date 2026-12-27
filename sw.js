const CACHE_NAME = 'mc-pwa-v1.4.0';
const PRECACHE_URLS = [
  './',
  './index.html',
  './app.js',
  './graph_lab.html',
  './builtin_cards.json',
  './manifest.json',
  './icon.svg',
  './katex/katex.min.css',
  './katex/katex.min.js',
  './katex/auto-render.min.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.startsWith('/api/')) return;
  if (url.origin !== self.location.origin) return;

  // KaTeX 字体与静态题库优先读缓存，HTML/JS 网络优先失败回退缓存
  const isStaticAsset = url.pathname.includes('/katex/') || url.pathname.includes('/diagrams/') || url.pathname.endsWith('icon.svg') || url.pathname.endsWith('manifest.json');
  if (isStaticAsset) {
    event.respondWith(
      caches.match(req).then(cached => cached || fetch(req).then(resp => {
        if (resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, clone));
        }
        return resp;
      }))
    );
  } else {
    event.respondWith(
      fetch(req).then(resp => {
        if (resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, clone));
        }
        return resp;
      }).catch(() => caches.match(req))
    );
  }
});
