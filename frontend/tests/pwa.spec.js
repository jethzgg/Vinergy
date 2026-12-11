import { test, expect } from '@playwright/test'

const mapStyleUrl = 'https://tiles.openfreemap.org/styles/liberty'

test.beforeEach(async ({ page }) => {
  await page.route(mapStyleUrl, (route) => route.abort())
})

test('PWA-01 manifest, icons, apple-touch-icon and theme-color metadata are valid', async ({ page, request }) => {
  await page.goto('/')

  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#059669')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest')
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/icons/apple-touch-icon.png')

  const manifestRes = await request.get('/manifest.webmanifest')
  expect(manifestRes.status()).toBe(200)
  const manifest = await manifestRes.json()

  expect(manifest.short_name).toBe('Vinergy')
  expect(manifest.start_url).toBe('/')
  expect(manifest.display).toBe('standalone')
  expect(manifest.theme_color).toBe('#059669')

  const sizes = manifest.icons.map((icon) => icon.sizes)
  expect(sizes).toContain('192x192')
  expect(sizes).toContain('512x512')

  const iconPaths = [
    ...manifest.icons.map((icon) => icon.src),
    '/icons/apple-touch-icon.png',
    '/favicon.svg',
  ]

  for (const iconPath of iconPaths) {
    const res = await request.get(iconPath)
    expect(res.status(), `icon ${iconPath} should return 200`).toBe(200)
    const body = await res.body()
    expect(body.byteLength, `icon ${iconPath} should be non-empty`).toBeGreaterThan(100)
  }
})

test('PWA-02 service worker caches app shell and keeps /api/v1/* and /_AMapService/* network-only', async ({ page }) => {
  await page.goto('/')

  const swState = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready
    const active = reg.active
    if (active && active.state !== 'activated') {
      await new Promise((resolve) => {
        const onStateChange = () => {
          if (active.state === 'activated') {
            active.removeEventListener('statechange', onStateChange)
            resolve()
          }
        }
        active.addEventListener('statechange', onStateChange)
        if (active.state === 'activated') resolve()
      })
    }
    return {
      activeState: reg.active?.state ?? null,
      scriptURL: reg.active?.scriptURL ?? null,
    }
  })

  expect(swState.activeState).toBe('activated')
  expect(swState.scriptURL).toMatch(/\/sw\.js$/)

  // Trigger same-origin requests to /api/v1/* and /_AMapService/* and verify SW never caches them.
  await page.evaluate(async () => {
    await fetch('/api/v1/stations?service_type=SWAPPING').catch(() => {})
    await fetch('/_AMapService/v3/config/district').catch(() => {})
  })

  const cachedUrls = await page.evaluate(async () => {
    const names = await caches.keys()
    const urls = []
    for (const name of names) {
      const cache = await caches.open(name)
      const requests = await cache.keys()
      for (const req of requests) {
        urls.push(new URL(req.url).pathname)
      }
    }
    return { names, urls }
  })

  expect(cachedUrls.names).toContain('vinergy-shell-dev')
  expect(cachedUrls.urls).toContain('/')
  expect(cachedUrls.urls).toContain('/index.html')
  expect(cachedUrls.urls).toContain('/manifest.webmanifest')
  expect(cachedUrls.urls).toContain('/icons/icon-192.png')
  expect(cachedUrls.urls).toContain('/icons/icon-512.png')
  expect(cachedUrls.urls).toContain('/icons/apple-touch-icon.png')

  expect(cachedUrls.urls.some((p) => p.startsWith('/api/v1'))).toBe(false)
  expect(cachedUrls.urls.some((p) => p.startsWith('/_AMapService'))).toBe(false)
})

test('PWA-03 offline banner appears when network drops and announces reconnection', async ({ page, context }) => {
  await page.goto('/')

  const offlineBanner = page.getByTestId('offline-banner')
  const onlineRestored = page.getByTestId('online-restored-banner')

  await expect(offlineBanner).toHaveCount(0)
  await expect(onlineRestored).toHaveCount(0)

  await context.setOffline(true)
  await expect(offlineBanner).toBeVisible()
  await expect(offlineBanner).toHaveAttribute('role', 'alert')
  await expect(offlineBanner).toContainText('Bạn đang ngoại tuyến')

  await context.setOffline(false)
  await expect(offlineBanner).toHaveCount(0)
  await expect(onlineRestored).toBeVisible()
  await expect(onlineRestored).toHaveAttribute('role', 'status')
  await expect(onlineRestored).toContainText('Đã kết nối lại mạng')
})
