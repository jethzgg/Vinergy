import { expect, test } from '@playwright/test'

test('the production app reopens offline after its first online visit', async ({ page, context }) => {
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)

  const session = await context.newCDPSession(page)
  const icons = await page.evaluate(async () => {
    const manifest = await (await fetch('/manifest.webmanifest')).json()
    const apple = document.querySelector('link[rel="apple-touch-icon"]').href
    return Promise.all([...manifest.icons, { src: apple, sizes: '180x180' }].map(async icon => {
      const bitmap = await createImageBitmap(await (await fetch(icon.src)).blob())
      return { declared: icon.sizes, actual: bitmap.width + 'x' + bitmap.height }
    }))
  })
  for (const icon of icons) expect(icon.actual).toBe(icon.declared)
  await session.send('Network.enable')
  await session.send('Network.clearBrowserCache')
  await session.send('Network.setCacheDisabled', { cacheDisabled: true })
  await context.setOffline(true)
  // Keep the OS connectivity signal offline across the worker-served navigation
  // as well as disabling transport in the page and worker targets.
  await session.send('Network.overrideNetworkState', {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  })

  const response = await page.reload()
  expect(response?.fromServiceWorker()).toBe(true)
  await expect(page.getByRole('heading', { name: 'Vinergy — Tìm trạm' })).toBeVisible()

  // The shell stays usable while live API and map requests still require a connection.
  const networkResults = await page.evaluate(() => Promise.allSettled([
    fetch('/api/v1/stations', { cache: 'no-store' }),
    fetch('/api/v1/reservations', { cache: 'no-store' }),
    fetch('/api/v1/reservations', { method: 'POST' }),
    fetch('/api/v1/chat', { method: 'POST' }),
    fetch('/_AMapService/v3/config/district', { cache: 'no-store' }),
  ]))
  expect(networkResults.map(result => result.status)).toEqual(Array(5).fill('rejected'))
  await expect(page.getByTestId('offline-banner')).toBeVisible()
  await expect(page.locator('#station-list li')).toHaveCount(0)
  await page.goto('/#orders')
  await expect(page.getByText('Kết nối mạng để cập nhật trạng thái đơn.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Chi tiết đơn đặt pin' })).toHaveCount(0)
})

test('activation removes obsolete Vinergy shells and preserves unrelated caches', async ({ page }) => {
  await page.goto('/favicon.svg')
  await page.evaluate(async () => {
    await caches.open('vinergy-shell-previous')
    await caches.open('other-application')
  })
  await page.goto('/')
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  const keys = await page.evaluate(() => caches.keys())
  expect(keys).toContain('other-application')
  expect(keys.filter(key => key.startsWith('vinergy-shell-'))).toEqual([expect.stringMatching(/^vinergy-shell-[0-9a-f]{12}$/)])
})

test('Chrome finds no installability errors in a regular profile', async ({ playwright, baseURL }) => {
  const profile = await playwright.chromium.launchPersistentContext('', { channel: process.env.PLAYWRIGHT_CHANNEL })
  try {
    const page = await profile.newPage()
    await page.goto(baseURL)
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    const session = await profile.newCDPSession(page)
    expect((await session.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([])
  } finally {
    await profile.close()
  }
})
