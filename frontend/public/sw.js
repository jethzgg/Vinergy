// Vite substitutes the production asset list and cache version at build time.
const BUILD = { version: 'dev', assets: [] }
const CACHE_PREFIX = 'vinergy-shell-'
const CACHE_NAME = CACHE_PREFIX + BUILD.version

const APP_SHELL_URLS = new Set([
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  ...BUILD.assets,
])

const NETWORK_ONLY_PREFIXES = ['/api/', '/_AMapService/']
const NETWORK_ONLY_PATHS = new Set(['/api', '/_AMapService', '/health', '/sw.js'])

function isNetworkOnly(pathname) {
  return NETWORK_ONLY_PATHS.has(pathname) ||
    NETWORK_ONLY_PREFIXES.some(prefix => pathname.startsWith(prefix))
}

async function precacheShell() {
  const entries = await Promise.all([...APP_SHELL_URLS].map(async url => {
    const request = new Request(url, { cache: 'reload' })
    const response = await fetch(request)
    if (!response.ok || response.type !== 'basic' || /no-store/i.test(response.headers.get('cache-control') || '')) {
      throw new Error('Could not cache the Vinergy app shell')
    }
    return [request, response]
  }))
  const cache = await caches.open(CACHE_NAME)
  await Promise.all(entries.map(([request, response]) => cache.put(request, response)))
}

self.addEventListener('install', event => {
  event.waitUntil(precacheShell())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    const outdated = keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
    await Promise.all(outdated.map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || isNetworkOnly(url.pathname)) return

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => {
      const shell = await caches.match('/index.html', { cacheName: CACHE_NAME })
      return shell ?? new Response('Bạn đang ngoại tuyến. Vui lòng kiểm tra kết nối và thử lại.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }))
  } else if (APP_SHELL_URLS.has(url.pathname)) {
    // The HTML module request can carry an Origin header absent from the same-origin precache request.
    event.respondWith(caches.match(request, { cacheName: CACHE_NAME, ignoreVary: true }).then(cached => cached ?? fetch(request)))
  }
})
