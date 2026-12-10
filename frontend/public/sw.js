/* ---------------------------------------------------------------------------
   Vinergy PWA Service Worker
   Policy:
   - Cache ONLY static / app-shell assets (same-origin GET).
   - STRICT network-only for /api/v1/*, /api/*, /_AMapService/*, /health,
     non-GET requests, cross-origin requests, and Vite dev endpoints.
   - Never cache responses with Cache-Control: no-store.
--------------------------------------------------------------------------- */

const CACHE_NAME = 'vinergy-shell-v1'

const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
]

const NETWORK_ONLY_PREFIXES = [
  '/api/v1/',
  '/api/',
  '/_AMapService/',
  '/@vite/',
  '/@react-refresh',
  '/@fs/',
  '/@id/',
  '/node_modules/',
  '/src/',
]

const NETWORK_ONLY_EXACT = new Set([
  '/api/v1',
  '/api',
  '/_AMapService',
  '/health',
  '/sw.js',
])

const STATIC_ASSET_RE =
  /\.(?:js|css|png|jpg|jpeg|svg|ico|webp|woff2?|webmanifest)$/i

function isNetworkOnlyPath(pathname) {
  if (NETWORK_ONLY_EXACT.has(pathname)) return true
  return NETWORK_ONLY_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

function isStaticAssetPath(pathname) {
  return (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/icons/') ||
    STATIC_ASSET_RE.test(pathname)
  )
}

function isCacheableResponse(response) {
  if (!response || !response.ok || response.type !== 'basic') return false
  const cacheControl = response.headers.get('cache-control') || ''
  if (cacheControl.toLowerCase().includes('no-store')) return false
  return true
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)

  // Strictly network-only for cross-origin requests (e.g. OpNavi SDK, external APIs).
  if (url.origin !== self.location.origin) return

  // Strictly network-only for /api/v1/*, /_AMapService/*, /health, sw.js, and dev paths.
  if (isNetworkOnlyPath(url.pathname)) return

  // App shell navigations: network-first, fallback to cached index.html when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableResponse(response)) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy))
          }
          return response
        })
        .catch(async () => {
          const cached =
            (await caches.match('/index.html')) || (await caches.match('/'))
          if (cached) return cached
          return new Response(
            '<!doctype html><html lang="vi"><meta charset="utf-8"><title>Vinergy — Ngoại tuyến</title><body style="font-family:system-ui,sans-serif;padding:2rem;background:#f1f5f9;color:#0f172a"><h1>Bạn đang ngoại tuyến</h1><p>Không thể tải ứng dụng khi mất kết nối mạng. Vui lòng kiểm tra kết nối và thử lại.</p></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          )
        }),
    )
    return
  }

  // Static assets: cache-first, populate cache on miss.
  if (isStaticAssetPath(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached
        return fetch(request).then((response) => {
          if (isCacheableResponse(response)) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
          }
          return response
        })
      }),
    )
  }
})
