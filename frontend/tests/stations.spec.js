import { test, expect } from '@playwright/test'

const card = (page, id) => page.locator('#station-list').getByRole('button', { name: new RegExp(id) })
const submit = page => page.getByRole('button', { name: 'Tìm trạm', exact: true }).click()
const dialog = page => page.getByRole('dialog')
const pins = page => page.locator('#station-map button.maplibregl-marker[title^="ST-"]')
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPoWLUbAAOrAe4EZ3drAAAAAElFTkSuQmCC', 'base64')
const styleUrl = 'https://tiles.openfreemap.org/styles/liberty'

test.beforeEach(async ({ page }) => {
  await page.route(styleUrl, route => route.abort())
})

async function enableMap(page) {
  await page.route(styleUrl, route => route.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] },
  }))
}

test('AE-01 list and map share order, selection, stock and directions', async ({ page, context }) => {
  await enableMap(page)
  await page.goto('/')
  const rows = page.locator('#station-list li button')
  await expect(rows).toHaveText([
    /ST-01.*0\.0 km/s, /ST-03.*0\.9 km/s, /ST-05.*1\.3 km/s, /ST-06.*1\.7 km/s,
  ])
  await expect(pins(page)).toHaveText(['ST-01', 'ST-03', 'ST-05', 'ST-06'])
  await expect(page.locator('.maplibregl-canvas')).toBeVisible()
  const detailRequest = page.waitForRequest(/stations\/ST-05\?/)
  await card(page, 'ST-05').click()
  const params = new URL((await detailRequest).url()).searchParams
  expect(Object.fromEntries(params)).toEqual({ family_code: 'FAM_A', lat: '21.005', lng: '105.8435' })
  await expect(pins(page).filter({ hasText: 'ST-05' })).toHaveClass(/vg-pin--selected/)
  await expect(dialog(page)).toContainText('Hết pin khả dụng')
  await expect(dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ })).toBeDisabled()
  await expect(dialog(page).getByRole('listitem').filter({ hasText: 'đang chọn' })).toHaveText(/LFP 48V.*0$/)
  const link = dialog(page).getByRole('link', { name: /Chỉ đường/ })
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  await context.route('https://www.google.com/maps/dir/**', route => route.fulfill({ body: 'Directions' }))
  const opened = context.waitForEvent('page')
  await link.click()
  const tab = await opened
  await expect(tab).toHaveURL('https://www.google.com/maps/dir/?api=1&destination=21.0032%2C105.856')
  await tab.close()
  await page.keyboard.press('Escape')
  await expect(card(page, 'ST-05')).toBeFocused()
  const map = page.getByRole('region', { name: 'Bản đồ trạm' })
  await expect(map.getByRole('button', { name: /^ST-/ })).toHaveCount(4)
  await expect(map.locator('[role="button"] button, button button')).toHaveCount(0)
  const marker = map.getByRole('button', { name: 'ST-03 — Vinergy Lê Đại Hành' })
  await marker.focus()
  await page.keyboard.press('Enter')
  await expect(card(page, 'ST-03')).toHaveAttribute('aria-current', 'true')
  await expect(dialog(page)).toContainText('Vinergy Lê Đại Hành')
  await expect(dialog(page)).toContainText('không hỗ trợ')
})

test('offline removes stock from list, map and details until the active filters fetch fresh results', async ({ page, context }) => {
  await enableMap(page)
  let fresh = false
  const outOfStock = station => ({
    ...station, available_batteries_by_family: { ...station.available_batteries_by_family, FAM_A: 0 },
    booking_eligible: false, ineligibility_reason: 'OUT_OF_STOCK',
  })
  await page.route('**/api/v1/stations?**', async route => {
    if (!fresh) return route.continue()
    const response = await route.fetch()
    const data = await response.json()
    const stations = data.stations.map(station => station.station_id === 'ST-01' ? outOfStock(station) : station)
    await route.fulfill({ response, json: { ...data, stations } })
  })
  await page.route('**/api/v1/stations/ST-01?**', async route => {
    if (!fresh) return route.continue()
    const response = await route.fetch()
    const data = await response.json()
    await route.fulfill({ response, json: { ...data, station: outOfStock(data.station) } })
  })

  await page.goto('/')
  const filter = page.getByRole('checkbox', { name: 'Chỉ trạm đang mở' })
  await filter.check()
  const row = card(page, 'ST-01')
  await expect(row).toContainText(/6\s*pin LFP 48V/)
  await expect(pins(page).filter({ hasText: 'ST-01' })).toBeVisible()
  await row.click()
  await expect(dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ })).toBeEnabled()

  await context.setOffline(true)
  await expect(page.getByTestId('offline-banner')).toBeVisible()
  await expect(page.locator('#header-demo-user')).toBeDisabled()
  await expect(row).toHaveCount(0)
  await expect(pins(page)).toHaveCount(0)
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Đặt tại trạm gần nhất đủ điều kiện' })).toHaveCount(0)

  fresh = true
  const refreshed = page.waitForRequest(request => /\/api\/v1\/stations\?/.test(request.url()))
  await context.setOffline(false)
  expect(new URL((await refreshed).url()).searchParams.get('only_open')).toBe('true')
  await expect(row).toContainText(/0\s*pin LFP 48V/)
  await expect(pins(page).filter({ hasText: 'ST-01' })).toBeVisible()
  await row.click()
  await expect(dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ })).toBeDisabled()
})

async function enableTiledMap(page) {
  const tiles = 'https://basemap.test/{z}/{x}/{y}.png'
  await page.route(styleUrl, route => route.fulfill({ json: {
    version: 8,
    sources: { vietnam: { type: 'raster', tiles: [tiles], tileSize: 256 } },
    layers: [{ id: 'base', type: 'raster', source: 'vietnam' }],
  } }))
}

test('retry fetches failed TileJSON again and loads its tiles', async ({ page }) => {
  const planet = 'https://basemap.test/planet'
  const tiles = 'https://basemap.test/tiles/{z}/{x}/{y}.png'
  await page.route(styleUrl, route => route.fulfill({ json: {
    version: 8, sources: { world: { type: 'raster', url: planet, tileSize: 256 } },
    layers: [{ id: 'world', type: 'raster', source: 'world' }],
  } }))
  let reads = 0
  await page.route(planet, route => ++reads === 1
    ? route.fulfill({ status: 503 })
    : route.fulfill({ json: { tilejson: '2.2.0', tiles: [tiles] } }))
  await page.route('https://basemap.test/tiles/**', route => route.fulfill({ contentType: 'image/png', body: pixel }))
  await page.goto('/')
  const retry = page.getByRole('button', { name: 'Tải lại bản đồ' })
  await expect(retry).toBeVisible()
  await expect(pins(page)).toHaveCount(4)
  const tile = page.waitForResponse(r => r.url().startsWith('https://basemap.test/tiles/') && r.ok())
  await retry.click()
  await tile
  expect(reads).toBe(2)
  await expect(retry).toHaveCount(0)
})

test('pending tiles reach their own deadline while station pins remain usable', async ({ page }) => {
  await enableTiledMap(page)
  await page.clock.install()
  let release
  const pending = new Promise(resolve => { release = resolve })
  await page.route('https://basemap.test/**', async route => {
    await pending
    await route.fulfill({ contentType: 'image/png', body: pixel })
  })
  try {
    const requested = page.waitForRequest('https://basemap.test/**')
    await page.goto('/')
    await requested
    await expect(pins(page)).toHaveCount(4)
    await page.clock.runFor(500)
    const retry = page.getByRole('button', { name: 'Tải lại bản đồ' })
    await expect(retry).toHaveCount(0)
    await page.clock.fastForward(21_000)
    await expect(retry).toBeVisible()
    await pins(page).filter({ hasText: 'ST-03' }).click()
    await expect(dialog(page)).toContainText('Vinergy Lê Đại Hành')
    release()
    await expect(retry).toHaveCount(0)
  } finally {
    release()
  }
})

test('retry cancels stalled tile requests and loads new tiles without replacing the pins', async ({ page }) => {
  await page.setViewportSize({ width: 2200, height: 1350 })
  await page.clock.install()
  await enableTiledMap(page)
  const stalledRequests = new Set()
  let stall = true
  page.on('requestfailed', request => stalledRequests.delete(request))
  await page.route('https://basemap.test/**', route => {
    if (stall) {
      stalledRequests.add(route.request())
      return
    }
    return route.fulfill({ contentType: 'image/png', body: pixel })
  })

  await page.goto('/')
  await expect(pins(page)).toHaveCount(4)
  // Fill MapLibre's raster image queue so another request cannot go through until a slot is freed.
  await expect.poll(() => stalledRequests.size).toBeGreaterThanOrEqual(16)
  await page.clock.runFor(500)
  await page.clock.fastForward(21_000)
  const retry = page.getByRole('button', { name: 'Tải lại bản đồ' })
  await expect(retry).toBeVisible()
  const marker = await pins(page).filter({ hasText: 'ST-03' }).elementHandle()
  const before = await marker.boundingBox()

  stall = false
  const tile = page.waitForResponse(r => r.url().startsWith('https://basemap.test/') && r.ok(), { timeout: 5000 })
  await retry.click()

  await tile
  await expect.poll(() => stalledRequests.size).toBe(0)
  await expect(retry).toHaveCount(0)
  expect(await marker.evaluate(element => element.isConnected)).toBe(true)
  const after = await marker.boundingBox()
  expect(after.x).toBeCloseTo(before.x, 0)
  expect(after.y).toBeCloseTo(before.y, 0)
})

test('a 503 on one basemap tile preserves all station pins and their details', async ({ page }) => {
  await enableTiledMap(page)
  let requests = 0
  await page.route('https://basemap.test/**', route => {
    requests++
    return requests === 1
      ? route.fulfill({ status: 503, body: 'Unavailable' })
      : route.fulfill({ contentType: 'image/png', body: pixel })
  })
  const failure = page.waitForResponse(res => res.url().startsWith('https://basemap.test/') && res.status() === 503)
  // Let the initial tile response arrive before fitting the returned stations.
  // A camera change can cancel that request before Chrome receives its status.
  await page.route('**/stations?**', async route => {
    await failure
    await route.continue()
  })
  await page.goto('/')
  await failure
  await expect(pins(page)).toHaveCount(4)
  await pins(page).filter({ hasText: 'ST-03' }).click()
  await expect(dialog(page)).toContainText('Vinergy Lê Đại Hành')
  await expect(page.getByText('Bản đồ tạm thời gián đoạn')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Tải lại bản đồ' })).toHaveCount(0)
  expect(requests).toBeGreaterThan(1)
})

for (const status of [404, 503]) {
  test('all initial tiles return ' + status + ': pins stay interactive and retry recovers', async ({ page }) => {
    await enableTiledMap(page)
    let offline = true
    await page.route('https://basemap.test/**', route => offline
      ? route.fulfill({ status, body: 'Unavailable' })
      : route.fulfill({ contentType: 'image/png', body: pixel }))
    await page.goto('/')
    const retry = page.getByRole('button', { name: 'Tải lại bản đồ' })
    await expect(retry).toBeVisible()
    await expect(pins(page)).toHaveCount(4)
    await pins(page).filter({ hasText: 'ST-03' }).click()
    await expect(dialog(page)).toContainText('Vinergy Lê Đại Hành')
    await page.keyboard.press('Escape')
    offline = false
    await retry.click()
    await expect(retry).toHaveCount(0)
  })
}

test('vector 404 placeholders leave the pins usable and offer a retry', async ({ page }) => {
  await page.route(styleUrl, route => route.fulfill({ json: {
    version: 8,
    sources: { base: { type: 'vector', tiles: ['https://basemap.test/{z}/{x}/{y}.pbf'] } },
    layers: [{ id: 'land', type: 'fill', source: 'base', 'source-layer': 'land' }],
  } }))
  await page.route('https://basemap.test/**', route => route.fulfill({ status: 404 }))
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Tải lại bản đồ' })).toBeVisible()
  await expect(pins(page)).toHaveCount(4)
})

test('evaluates uncached tiles again after switching locations and recovers on return', async ({ page }) => {
  await enableTiledMap(page)
  let offline = false
  await page.route('https://basemap.test/**', route => offline
    ? route.fulfill({ status: 503, body: 'Unavailable' })
    : route.fulfill({ contentType: 'image/png', body: pixel }))
  await page.goto('/')
  await expect(pins(page)).toHaveCount(4)
  offline = true
  await page.getByRole('button', { name: 'Đổi vị trí' }).click()
  await page.locator('#lat').fill('10.77')
  await page.locator('#lng').fill('106.70')
  await submit(page)
  const retry = page.getByRole('button', { name: 'Tải lại bản đồ' })
  await expect(retry).toBeVisible()
  offline = false
  await page.getByRole('button', { name: 'Hai Bà Trưng', exact: true }).click()
  await expect(pins(page)).toHaveCount(4)
  await expect(retry).toHaveCount(0)
})

test('AE-05 empty, network failure and retry clear stale pins and cards', async ({ page }) => {
  await enableMap(page)
  await page.goto('/')
  await expect(pins(page)).toHaveCount(4)
  await page.getByRole('button', { name: 'Đổi vị trí' }).click()
  await page.locator('#radius').fill('0.5')
  await page.getByRole('button', { name: 'Ngoại thành Hà Nội', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Không tìm thấy trạm phù hợp/ })).toBeVisible()
  await expect(pins(page)).toHaveCount(0)
  await expect(page.locator('#station-list li button')).toHaveCount(0)
  await page.getByRole('button', { name: 'Hai Bà Trưng', exact: true }).click()
  await expect(pins(page)).toHaveCount(1)
  await page.route('**/stations?**', route => route.abort(), { times: 1 })
  await submit(page)
  await expect(page.getByRole('alert')).toContainText('Không kết nối')
  await expect(pins(page)).toHaveCount(0)
  await expect(card(page, 'ST-01')).toHaveCount(0)
  await page.getByRole('button', { name: 'Thử lại', exact: true }).click()
  await expect(pins(page)).toHaveCount(1)
})

for (const [mode, notice] of [[1, 'Quyền vị trí bị từ chối'], [3, 'Hết thời gian chờ'], [0, 'không hỗ trợ định vị']]) {
  test(`AE-04 location failure ${mode} permits manual recovery; AE-07 field validation`, async ({ page }) => {
    await page.addInitScript(code => Object.defineProperty(navigator, 'geolocation', {
      value: code ? { getCurrentPosition: (_, fail) => fail({ code }) } : undefined,
    }), mode)
    await page.goto('/')
    await page.getByRole('button', { name: 'Đổi vị trí' }).click()
    await page.getByRole('button', { name: 'Dùng vị trí của tôi' }).click()
    await expect(page.getByRole('status')).toContainText(notice)
    await expect(page.locator('#lat')).toHaveValue('')
    await expect(page.locator('#lng')).toHaveValue('')
    await page.locator('#lat').fill('91')
    await page.locator('#radius').fill('-1')
    await submit(page)
    for (const id of ['lat', 'lng', 'radius']) await expect(page.locator('#' + id)).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByRole('alert')).toContainText('Thông tin tìm kiếm chưa hợp lệ')
    await page.locator('#radius').fill('')
    const search = page.waitForRequest(/stations\?/)
    await page.locator('form').getByRole('button', { name: 'Hoàn Kiếm', exact: true }).click()
    const query = new URL((await search).url()).searchParams
    expect(query.has('radius_km')).toBe(false)
    expect(query.get('lat')).toBe('21.0285')
    await expect(card(page, 'ST-08')).toBeVisible()
  })
}

test('AE-06 unavailable basemap map preserves filters, list and station details', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Bản đồ tạm thời gián đoạn')).toBeVisible()
  await page.locator('#radius').fill('')
  await page.getByLabel('Chỉ trạm đang mở').uncheck()
  await expect(card(page, 'ST-09')).toContainText('Trạm đang đóng cửa')
  await page.getByRole('radio', { name: 'Sạc', exact: true }).check({ force: true })
  await card(page, 'ST-02').click()
  await expect(dialog(page)).toContainText('Chỉ có cổng sạc')
  await expect(dialog(page)).toContainText('Cổng sạc')
  await expect(dialog(page).getByRole('link')).toHaveAttribute('href', /20.9958%2C105.8675/)
})

test('AE-02 drawer shows authoritative incompatibility after a compatibility change', async ({ page }) => {
  // Represent an earlier list snapshot that still included ST-04. Detail
  // requests go directly to FastAPI with the real current family (FAM_A).
  await page.route('**/stations?**', async route => {
    const response = await route.fetch()
    const body = await response.json()
    const url = new URL(route.request().url())
    url.searchParams.set('family_code', 'FAM_B')
    const previous = await (await route.fetch({ url: url.href })).json()
    body.stations.push(previous.stations.find(station => station.station_id === 'ST-04'))
    body.total = body.stations.length
    await route.fulfill({ response, json: body })
  })
  await page.goto('/')
  await card(page, 'ST-04').click()
  await expect(dialog(page)).toContainText('Không hỗ trợ nhóm pin đang chọn')
  await expect(dialog(page).getByRole('listitem').filter({ hasText: 'LFP 48V' })).toContainText('không hỗ trợ')
  await expect(dialog(page).getByRole('listitem').filter({ hasText: 'LFP 72V' })).toContainText('5')
})

test('detail without coordinates shows a retryable error and recovers', async ({ page }) => {
  const detailUrl = '**/stations/ST-01?**'
  await page.route(detailUrl, async route => {
    const response = await route.fetch()
    const body = await response.json()
    delete body.station.coordinates
    await route.fulfill({ response, json: body })
  })
  await page.goto('/')
  await card(page, 'ST-01').click()
  await expect(dialog(page).getByRole('alert')).toContainText('Phản hồi dịch vụ trạm không hợp lệ.')
  await expect(dialog(page).getByRole('link')).toHaveCount(0)
  await page.unroute(detailUrl)
  await dialog(page).getByRole('button', { name: 'Thử lại' }).click()
  await expect(dialog(page)).toContainText('Vinergy Bách Khoa')
  await expect(dialog(page).getByRole('link')).toHaveAttribute('href', /destination=21\.005%2C105\.8435$/)
})

test('detail loading, closing during request, retry and station not found', async ({ page }) => {
  await page.goto('/')
  let release, delivered
  const finished = new Promise(resolve => { delivered = resolve })
  const delay = new Promise(resolve => { release = resolve })
  await page.route('**/stations/ST-01?**', async route => {
    const response = await route.fetch()
    await delay
    await route.fulfill({ response })
    delivered()
  })
  await card(page, 'ST-01').click()
  await expect(dialog(page)).toContainText('Đang tải chi tiết')
  await page.keyboard.press('Escape')
  await page.route('**/stations/ST-03?**', route => route.fulfill({ status: 503, body: '' }))
  await card(page, 'ST-03').click()
  await expect(dialog(page).getByRole('alert')).toContainText('HTTP 503')
  await page.unroute('**/stations/ST-03?**')
  await dialog(page).getByRole('button', { name: 'Thử lại' }).click()
  await expect(dialog(page)).toContainText('Vinergy Lê Đại Hành')
  release()
  await finished
  await expect(dialog(page)).toContainText('Vinergy Lê Đại Hành')
  await page.keyboard.press('Escape')
  await page.route('**/stations/ST-05?**', async route => {
    await route.fulfill({ response: await route.fetch({ url: route.request().url().replace('ST-05', 'ST-99') }) })
  })
  await card(page, 'ST-05').click()
  await expect(dialog(page).getByRole('alert')).toContainText('Không tìm thấy trạm')
})

test('a newer family search wins when responses arrive out of order', async ({ page }) => {
  await page.goto('/')
  await expect(card(page, 'ST-03')).toBeVisible()
  let release, delivered
  const finished = new Promise(resolve => { delivered = resolve })
  const delay = new Promise(resolve => { release = resolve })
  await page.route('**/stations?**', async route => {
    const response = await route.fetch()
    const delayed = new URL(route.request().url()).searchParams.get('family_code') === 'FAM_B'
    if (delayed) await delay
    await route.fulfill({ response })
    if (delayed) delivered()
  })
  await page.locator('#family').selectOption('FAM_B')
  await expect(page.getByText('Đang tìm trạm…')).toBeVisible()
  await page.locator('#family').selectOption('FAM_A')
  await expect(card(page, 'ST-03')).toBeVisible()
  release()
  await finished
  await expect(card(page, 'ST-04')).toHaveCount(0)
})

test('geolocation success searches from the granted coordinates on mobile', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 21.0285, longitude: 105.8542 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Ẩn bản đồ' }).click()
  await page.getByRole('button', { name: 'Đổi vị trí' }).click()
  await page.getByRole('button', { name: 'Dùng vị trí của tôi' }).click()
  await expect(page.locator('#lat')).toHaveValue('21.028500')
  await expect(card(page, 'ST-08')).toBeVisible()
  await card(page, 'ST-08').click()
  await expect(dialog(page)).toContainText('Vinergy Tràng Tiền')
})

test('a server failure is retryable and does not become an empty search', async ({ page }) => {
  await page.route('**/stations?**', route => route.fulfill({
    status: 500, json: { error: { code: 'INTERNAL_ERROR', message: 'Đã xảy ra lỗi máy chủ.', details: [] } },
  }))
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Dịch vụ tìm trạm đang gặp sự cố')
  await expect(page.getByRole('heading', { name: /Không tìm thấy trạm phù hợp/ })).toHaveCount(0)
  await page.unroute('**/stations?**')
  await page.getByRole('button', { name: 'Thử lại' }).click()
  await expect(card(page, 'ST-01')).toBeVisible()
})

test('retry loads basemap after a failed style request', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Bản đồ tạm thời gián đoạn')).toBeVisible()
  await enableMap(page)
  await page.getByRole('button', { name: 'Tải lại bản đồ' }).click()
  await expect(pins(page)).toHaveCount(4)
  await expect(page.locator('.maplibregl-canvas')).toBeVisible()
})
