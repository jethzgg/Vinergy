import { expect, test } from '@playwright/test'

test('the production app reopens offline after its first online visit', async ({ page, context }) => {
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)

  const session = await context.newCDPSession(page)
  await session.send('Network.enable')
  await session.send('Network.clearBrowserCache')
  await session.send('Network.setCacheDisabled', { cacheDisabled: true })
  await context.setOffline(true)

  const response = await page.reload()
  expect(response?.fromServiceWorker()).toBe(true)
  await expect(page.getByRole('heading', { name: 'Vinergy — Tìm trạm' })).toBeVisible()

  // The shell stays usable while live API and map requests still require a connection.
  const networkResults = await page.evaluate(() => Promise.allSettled([
    fetch('/api/v1/stations', { cache: 'no-store' }),
    fetch('/_AMapService/v3/config/district', { cache: 'no-store' }),
  ]))
  expect(networkResults.map(result => result.status)).toEqual(['rejected', 'rejected'])
})
