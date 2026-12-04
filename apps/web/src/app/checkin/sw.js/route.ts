// M14-03: the check-in app's service worker (scope /checkin/). It keeps the app's page and its
// script files so the app opens without a connection; it never keeps API answers (the app keeps
// its own small roster and scan queue in IndexedDB, WD-192).

export const dynamic = 'force-static';

export const CHECKIN_CACHE = 'whin-checkin-v1';

export const SERVICE_WORKER = `
const CACHE = '${CHECKIN_CACHE}';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('whin-checkin-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});
function keep(request, response) {
  if (response && response.ok && response.type === 'basic') {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
}
// The page asks to keep what it already loaded (the first visit, before this worker was in charge).
self.addEventListener('message', (event) => {
  const urls = event.data && Array.isArray(event.data.keep) ? event.data.keep : [];
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        urls
          .filter((url) => typeof url === 'string' && new URL(url, self.location.origin).origin === self.location.origin)
          .map((url) => fetch(url, { credentials: 'same-origin' }).then((response) => (response.ok ? cache.put(url, response) : undefined)).catch(() => undefined)),
      ),
    ),
  );
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    // The page: the network first (fresh sign-in and code), the kept copy when offline.
    event.respondWith(
      fetch(request)
        .then((response) => keep(url.pathname, response))
        .catch(() => caches.match(url.pathname).then((hit) => hit || Response.error())),
    );
    return;
  }
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/_next/image')) {
    // Script, style and font files never change under the same name: the kept copy first.
    event.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((response) => keep(request, response))));
  }
});
`;

export function GET() {
  return new Response(SERVICE_WORKER, {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Service-Worker-Allowed': '/checkin/',
    },
  });
}
