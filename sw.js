// Service worker: makes the app installable and usable offline.
// App files: network-first (so updates show up), falling back to cache.
// Libraries and fonts: cache-first (large, rarely change).
const VERSION = 'v3';
const SHELL = `shell-${VERSION}`;
const STATIC = `static-${VERSION}`;

const SHELL_FILES = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/store.js', 'js/detect.js', 'js/filters.js', 'js/cropper.js', 'js/pdf.js',
  'icons/icon-192.png', 'icons/icon-512.png',
];
const STATIC_FILES = ['vendor/opencv.js', 'vendor/jspdf.umd.min.js', 'vendor/Sortable.min.js'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await (await caches.open(SHELL)).addAll(SHELL_FILES);
    await (await caches.open(STATIC)).addAll(STATIC_FILES);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, STATIC]);
    for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  const isVendor = url.origin === location.origin && url.pathname.includes('/vendor/');

  if (isFont || isVendor) {
    event.respondWith(cacheFirst(req));
  } else if (url.origin === location.origin) {
    event.respondWith(networkFirst(req));
  }
});

async function cacheFirst(req) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
    return Response.error();
  }
}
