/* sw.js — offline shell for رفيق.
   Everything is local: no third-party requests, no analytics. */

const VERSION = 'v3.3.0';
const SHELL = [
  './',
  'index.html',
  'css/style.css',
  'js/app.js',
  'js/prayer.js',
  'js/data.js',
  'js/quran.js',
  'js/duas.js',
  'js/features.js',
  'manifest.webmanifest',
  'fonts/ui-arabic-400.woff2',
  'fonts/ui-arabic-500.woff2',
  'fonts/ui-arabic-600.woff2',
  'fonts/ui-arabic-700.woff2',
  'fonts/ui-latin-400.woff2',
  'fonts/ui-latin-500.woff2',
  'fonts/ui-latin-600.woff2',
  'fonts/ui-latin-700.woff2',
  'fonts/quran-naskh.woff2',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // never touch third parties

  // The Quran text is large: cache on first use, then serve from cache.
  if (url.pathname.endsWith('/data/quran.json') || url.pathname.endsWith('/data/quran.json.gz')) {
    event.respondWith(
      caches.open(VERSION).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  // Navigations go to the network first, so a new deploy shows up on the next open
  // while the cached shell still covers offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put('index.html', copy));
        }
        return res;
      }).catch(() => caches.match('index.html').then((hit) => hit || caches.match('./')))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match('index.html'));
    })
  );
});

/* ---------------- web push ---------------- */

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = {}; }
  const title = d.title || 'رفيق';
  const body = d.body || '';
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    list.forEach((c) => c.postMessage({ type: 'push-received', title, body, at: Date.now() }));
    await self.registration.showNotification(title, {
      body,
      dir: 'rtl',
      lang: 'ar',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      tag: d.tag || 'rafiq',
      renotify: false,
      data: { url: d.url || './' },
      vibrate: [90, 40, 90],
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if ('focus' in c) { c.postMessage({ type: 'open-prayer' }); return c.focus(); }
    }
    if (self.clients.openWindow) return self.clients.openWindow('./');
    return null;
  })());
});
