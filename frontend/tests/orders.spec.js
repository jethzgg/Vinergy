import { expect, test } from '@playwright/test'

const ids = [1, 2, 3].map(n => 'cc72095c-2531-423a-8552-00000000000' + n)
const ordersPath = '**/api/v1/reservations'
const row = (page, id) => page.getByRole('button', { name: new RegExp(id) })
const panel = page => page.getByRole('region', { name: 'Chi tiết đơn đặt pin' })
const cancelButton = page => panel(page).getByRole('button', { name: 'Hủy đơn này' })
const dialog = page => page.getByRole('dialog', { name: 'Hủy đơn đặt pin?' })
const response = (reservation) => ({ is_simulated: true, reservation })
const history = (reservations) => ({ is_simulated: true, reservations, total: reservations.length, query: { status: null } })
const failure = (route, status, code, message) => route.fulfill({ status, json: { error: { code, message, details: [] } } })

function order(index, status = 'ACTIVE') {
  const now = Date.now()
  return {
    reservation_id: ids[index], status, draft_id: 'ce1b675e-262a-449e-89c0-f186278df049',
    station: { station_id: 'ST-01', name: 'Vinergy Demo Station 01', area_label: 'Hai Ba Trung demo area',
      coordinates: { lat: 21.005, lng: 105.8435 } },
    family_code: 'FAM_A', quantity: 1, created_at: new Date(now - 1800_000).toISOString(),
    expires_at: new Date(now + (status === 'EXPIRED' ? -60_000 : 600_000)).toISOString(),
    cancelled_at: status === 'CANCELLED' ? new Date(now - 30_000).toISOString() : null,
    expired_at: status === 'EXPIRED' ? new Date(now - 60_000).toISOString() : null,
  }
}

function gate() {
  let release
  const promise = new Promise(resolve => { release = resolve })
  return { promise, release }
}

// Only the test transport owns these fixtures. The UI goes through fetch and the demo session.
async function setup(page, initialOrders) {
  const state = { user: 'USER-A', orders: { 'USER-A': initialOrders, 'USER-B': [] }, lists: 0, details: 0 }
  await page.route('https://tiles.openfreemap.org/styles/liberty', route => route.abort())
  await page.route('**/api/v1/demo-session', async route => {
    if (route.request().method() === 'POST') state.user = route.request().postDataJSON().demo_user
    await route.fulfill({ json: { session: { demo_user: state.user }, csrf_token: 'csrf-' + state.user } })
  })
  await page.route(ordersPath, async route => {
    expect(route.request().method()).toBe('GET')
    state.lists++
    await route.fulfill({ json: history(state.orders[state.user]) })
  })
  await page.route(ordersPath + '/*', async route => {
    expect(route.request().method()).toBe('GET')
    state.details++
    const id = route.request().url().split('/').pop()
    const item = state.orders[state.user].find(o => o.reservation_id === id)
    if (item) await route.fulfill({ json: response(item) })
    else await failure(route, 404, 'RESERVATION_NOT_FOUND', 'Không tìm thấy đơn.')
  })
  return state
}

async function openCancellation(page) {
  await page.goto('/#orders/' + ids[0])
  await cancelButton(page).click()
  await expect(dialog(page)).toContainText(ids[0])
}

test('history entry, status filters, detail fields, terminal actions and reload', async ({ page }) => {
  const state = await setup(page, [order(2, 'EXPIRED'), order(1, 'CANCELLED'), order(0)])
  await page.goto('/')
  await page.getByRole('link', { name: 'Đơn của tôi' }).click()
  const list = page.getByRole('region', { name: 'Đơn của tôi' })
  await expect(list.getByRole('button', { name: /cc72095c/ })).toHaveText([
    new RegExp(ids[2]), new RegExp(ids[1]), new RegExp(ids[0]),
  ])
  for (const [index, label, status] of [[1, 'Đã hủy', 'CANCELLED'], [2, 'Hết hạn', 'EXPIRED']]) {
    await list.getByRole('button', { name: label, exact: true }).click()
    await expect(row(page, ids[0])).toHaveCount(0)
    await row(page, ids[index]).click()
    await expect(panel(page)).toContainText(status)
    await expect(cancelButton(page)).toHaveCount(0)
  }
  await list.getByRole('button', { name: 'Tất cả' }).click()
  await row(page, ids[0]).click()
  await expect(panel(page)).toContainText('ACTIVE')
  await expect(panel(page)).toContainText('21.005, 105.8435')
  await expect(panel(page)).toContainText('FAM_A · 1 pin')
  await expect(cancelButton(page)).toBeEnabled()
  state.orders['USER-A'][2] = order(0, 'EXPIRED')
  await page.reload()
  await expect(panel(page)).toContainText('EXPIRED')
  await expect(row(page, ids[0])).toContainText('Hết hạn')
  await expect(cancelButton(page)).toHaveCount(0)
})

test('mobile details tolerate missing location and the confirmation keeps keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const item = order(0)
  delete item.station.coordinates
  delete item.station.area_label
  await setup(page, [item])
  await page.goto('/#orders')
  await row(page, ids[0]).focus()
  await page.keyboard.press('Enter')
  await expect(panel(page).getByRole('heading')).toBeFocused()
  await expect(cancelButton(page)).toBeEnabled()
  await expect(panel(page).getByRole('link', { name: 'Chỉ đường tới trạm' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await cancelButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('button', { name: 'Giữ lại đơn' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog(page).getByRole('button', { name: 'Xác nhận hủy đơn' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog(page).getByRole('button', { name: 'Đóng hộp thoại hủy đơn' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(cancelButton(page)).toBeFocused()
})

test('confirmed cancel sends one cookie/CSRF write and reads both resources', async ({ page, context }) => {
  const state = await setup(page, [order(0)])
  await context.addCookies([{ url: 'http://127.0.0.1:8013', name: 'vinergy_sid', value: 'test-only', httpOnly: true }])
  const pending = gate()
  let writes = 0
  await page.route(ordersPath + '/*/cancel', async route => {
    writes++
    expect(route.request().method()).toBe('POST')
    const headers = await route.request().allHeaders()
    expect(headers['x-csrf-token']).toBe('csrf-USER-A')
    expect(headers.cookie).toContain('vinergy_sid=test-only')
    expect(headers['idempotency-key']).toBeUndefined()
    expect(route.request().postData()).toBeNull()
    await pending.promise
    state.orders['USER-A'][0] = order(0, 'CANCELLED')
    await route.fulfill({ json: response(state.orders['USER-A'][0]) })
  })
  await openCancellation(page)
  await expect(dialog(page).getByRole('button', { name: 'Giữ lại đơn' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(cancelButton(page)).toBeFocused()
  await cancelButton(page).click()
  const before = [state.lists, state.details]
  await dialog(page).getByRole('button', { name: 'Xác nhận hủy đơn' }).evaluate(button => {
    button.click()
    button.click()
  })
  await expect(dialog(page).getByRole('button', { name: 'Đang hủy đơn…' })).toBeDisabled()
  await expect(panel(page)).toContainText('ACTIVE')
  expect(writes).toBe(1)
  pending.release()
  await expect(panel(page)).toContainText('CANCELLED')
  await expect(row(page, ids[0])).toContainText('Đã hủy')
  expect(state.lists).toBeGreaterThan(before[0])
  expect(state.details).toBeGreaterThan(before[1])
  expect(writes).toBe(1)
  await expect(cancelButton(page)).toHaveCount(0)
})

for (const outcome of ['expired', 'conflict', 'lost response', 'csrf']) {
  test('cancel reconciles ' + outcome, async ({ page }) => {
    const state = await setup(page, [order(0)])
    let writes = 0
    await page.route(ordersPath + '/*/cancel', async route => {
      writes++
      if (outcome === 'csrf') return failure(route, 403, 'CSRF_INVALID', 'CSRF')
      state.orders['USER-A'][0] = order(0, outcome === 'lost response' ? 'CANCELLED' : 'EXPIRED')
      if (outcome === 'lost response') return route.abort('connectionreset')
      if (outcome === 'conflict') return failure(route, 409, 'CONFLICT', 'Trạng thái đã thay đổi.')
      await route.fulfill({ json: response(state.orders['USER-A'][0]) })
    })
    await openCancellation(page)
    const before = [state.lists, state.details]
    await dialog(page).getByRole('button', { name: 'Xác nhận hủy đơn' }).click()
    if (outcome === 'csrf') {
      await panel(page).getByRole('button', { name: 'Làm mới phiên' }).click()
      await expect(cancelButton(page)).toBeEnabled()
    } else {
      await expect(panel(page)).toContainText(outcome === 'lost response' ? 'CANCELLED' : 'EXPIRED')
      await expect(panel(page)).toContainText({
        conflict: 'Trạng thái đã thay đổi', expired: 'hết hạn theo giờ máy chủ', 'lost response': 'Đã đối soát',
      }[outcome])
      await expect(cancelButton(page)).toHaveCount(0)
    }
    expect(state.lists).toBeGreaterThan(before[0])
    expect(state.details).toBeGreaterThan(before[1])
    expect(writes).toBe(1)
  })
}

test('lost cancellation and failed reads are recoverable without resending the write', async ({ page }) => {
  const state = await setup(page, [order(0)])
  let writes = 0
  await openCancellation(page)
  await page.route(ordersPath + '/*/cancel', async route => {
    writes++
    state.orders['USER-A'][0] = order(0, 'CANCELLED')
    await route.abort()
  })
  for (const path of [ordersPath, ordersPath + '/' + ids[0]]) {
    await page.route(path, route => route.abort(), { times: 1 })
  }
  await dialog(page).getByRole('button', { name: 'Xác nhận hủy đơn' }).click()
  await expect(panel(page)).toContainText('Chưa rõ kết quả hủy')
  await expect(panel(page).getByRole('alert')).toBeVisible()
  await expect(cancelButton(page)).toHaveCount(0)
  await panel(page).getByRole('button', { name: 'Làm mới chi tiết' }).click()
  await expect(panel(page)).toContainText('Đã đối soát')
  await expect(panel(page)).toContainText('CANCELLED')
  expect(writes).toBe(1)
})

test('empty history, missing endpoint, transport failure and retry', async ({ page }) => {
  await setup(page, [])
  let mode = 'unavailable'
  const pending = gate()
  await page.route(ordersPath, async route => {
    if (mode === 'unavailable') {
      await pending.promise
      return failure(route, 404, 'ROUTE_NOT_FOUND', 'Không tìm thấy đường dẫn.')
    }
    if (mode === 'network') return route.abort()
    if (mode === 'server') return failure(route, 500, 'INTERNAL_ERROR', 'Lỗi máy chủ.')
    return route.fallback()
  })
  await page.goto('/#orders')
  await expect(page.getByText('Đang tải danh sách đơn…')).toBeVisible()
  pending.release()
  await expect(page.getByRole('alert')).toContainText('chưa khả dụng')
  const refresh = page.getByRole('button', { name: 'Làm mới', exact: true })
  mode = 'network'
  await refresh.click()
  await expect(page.getByRole('alert')).toContainText('Không kết nối')
  mode = 'server'
  await refresh.click()
  await expect(page.getByRole('alert')).toContainText('Lỗi máy chủ')
  mode = 'empty'
  await refresh.click()
  await expect(page.getByText('Bạn chưa có đơn đặt pin.')).toBeVisible()
})

test('an old detail response cannot replace the newly selected reservation', async ({ page }) => {
  await setup(page, [order(0), order(1, 'CANCELLED')])
  const pending = gate()
  await page.route(ordersPath + '/' + ids[0], async route => {
    await pending.promise
    await route.fulfill({ json: response(order(0)) })
  })
  await page.goto('/#orders')
  await row(page, ids[0]).click()
  await expect(panel(page)).toContainText('Đang tải chi tiết đơn')
  await row(page, ids[1]).click()
  await expect(panel(page)).toContainText('CANCELLED')
  pending.release()
  await expect(panel(page)).toContainText(ids[1])
  await expect(panel(page)).not.toContainText(ids[0])
})

test('switching user clears selection and rejects outstanding history and detail responses', async ({ page }) => {
  const state = await setup(page, [order(0)])
  state.orders['USER-B'] = [order(2, 'EXPIRED')]
  await page.goto('/#orders/' + ids[0])
  await expect(panel(page)).toContainText('ACTIVE')
  const pending = gate()
  let waiting = 0
  for (const [path, body] of [[ordersPath, history([order(0)])], [ordersPath + '/' + ids[0], response(order(0))]]) {
    await page.route(path, async route => {
      if (state.user === 'USER-B') return route.fallback()
      waiting++
      await pending.promise
      await route.fulfill({ json: body })
    })
  }
  await page.getByRole('button', { name: 'Làm mới', exact: true }).click()
  await expect.poll(() => waiting).toBe(2)
  await page.getByLabel('Phiên demo:').selectOption('USER-B')
  await expect(row(page, ids[2])).toBeVisible()
  pending.release()
  await expect(page.getByText(ids[0], { exact: true })).toHaveCount(0)
  await expect(page).toHaveURL(/#orders$/)
  await row(page, ids[2]).click()
  await expect(panel(page)).toContainText('EXPIRED')
})

test('401 discards private data, demo login recovers, another owner gets a generic 404', async ({ page }) => {
  await setup(page, [order(0)])
  await page.goto('/#orders/' + ids[0])
  await expect(panel(page)).toContainText('ACTIVE')
  await page.route(ordersPath, route => failure(route, 401, 'SESSION_EXPIRED', 'Phiên đã hết hạn.'), { times: 1 })
  await page.getByRole('button', { name: 'Làm mới', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Phiên demo không còn hiệu lực')
  await expect(page.getByText(ids[0], { exact: true })).toHaveCount(0)
  await page.getByLabel('Phiên demo:').selectOption('USER-B')
  await expect(page.getByText('Bạn chưa có đơn đặt pin.')).toBeVisible()
  await page.goto('/#orders/' + ids[0])
  await expect(panel(page).getByRole('alert')).toContainText('Không tìm thấy đơn đặt pin trong phiên hiện tại')
  await expect(cancelButton(page)).toHaveCount(0)
})

test('reaching the displayed deadline triggers a read and preserves ACTIVE until the server changes it', async ({ page }) => {
  const item = order(0)
  const now = new Date()
  item.expires_at = new Date(now.getTime() + 60_000).toISOString()
  await page.clock.install({ time: now })
  const state = await setup(page, [item])
  await page.goto('/#orders/' + ids[0])
  await expect(panel(page)).toContainText('ACTIVE')
  const before = state.details
  await page.clock.fastForward(61_000)
  await expect.poll(() => state.details).toBeGreaterThan(before)
  await expect(cancelButton(page)).toBeEnabled()
  state.orders['USER-A'][0] = order(0, 'EXPIRED')
  await panel(page).getByRole('button', { name: 'Làm mới chi tiết' }).click()
  await expect(panel(page)).toContainText('EXPIRED')
  await expect(row(page, ids[0])).toContainText('Hết hạn')
})

test('cancel returning 401 closes dialog, clears private data and surfaces session alert', async ({ page }) => {
  await setup(page, [order(0)])
  await page.route(ordersPath + '/*/cancel', route => failure(route, 401, 'SESSION_EXPIRED', 'Phiên đã hết hạn.'))
  await openCancellation(page)
  await dialog(page).getByRole('button', { name: 'Xác nhận hủy đơn' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText('Phiên demo không còn hiệu lực')
  await expect(page.getByText(ids[0], { exact: true })).toHaveCount(0)
  await expect(page).toHaveURL(/#orders$/)
})

test('cold-loading #orders skips station search and returning to #stations guards invalid edits', async ({ page }) => {
  let stationCalls = 0
  await setup(page, [order(0)])
  await page.route('**/api/v1/stations?**', async route => {
    stationCalls++
    await route.continue()
  })
  await page.goto('/#orders')
  await expect(page.getByRole('region', { name: 'Đơn của tôi' })).toBeVisible()
  expect(stationCalls).toBe(0)
  await page.getByRole('link', { name: 'Tìm trạm' }).click()
  await expect(page.locator('#station-list')).toBeVisible()
  await expect.poll(() => stationCalls).toBe(1)
  await page.getByRole('button', { name: 'Đổi vị trí' }).click()
  await page.locator('#lat').fill('')
  await page.getByRole('link', { name: 'Đơn của tôi' }).click()
  await expect(page.getByRole('region', { name: 'Đơn của tôi' })).toBeVisible()
  await page.getByRole('link', { name: 'Tìm trạm' }).click()
  await expect(page.locator('#lat')).toHaveValue('')
  await expect(page.getByText('Hãy sửa các trường được đánh dấu.')).toHaveCount(0)
  expect(stationCalls).toBe(1)
})

test('selecting an ACTIVE row whose detail returns EXPIRED syncs the OrderList badge', async ({ page }) => {
  const state = await setup(page, [order(0)])
  await page.goto('/#orders')
  await expect(row(page, ids[0])).toContainText('Đang giữ pin')
  state.orders['USER-A'][0] = order(0, 'EXPIRED')
  await row(page, ids[0]).click()
  await expect(panel(page)).toContainText('EXPIRED')
  await expect(row(page, ids[0])).toContainText('Hết hạn')
})

test('deadline expiry while CancelOrderDialog is open keeps dialog open and preserves focus', async ({ page }) => {
  const item = order(0)
  const now = new Date()
  item.expires_at = new Date(now.getTime() + 60_000).toISOString()
  await page.clock.install({ time: now })
  const state = await setup(page, [item])
  await page.route(ordersPath + '/*/cancel', async route => {
    state.orders['USER-A'][0] = order(0, 'EXPIRED')
    await route.fulfill({ json: response(state.orders['USER-A'][0]) })
  })
  await openCancellation(page)
  await expect(dialog(page).getByRole('button', { name: 'Giữ lại đơn' })).toBeFocused()
  await page.clock.fastForward(61_000)
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).getByRole('button', { name: 'Giữ lại đơn' })).toBeFocused()
  await dialog(page).getByRole('button', { name: 'Xác nhận hủy đơn' }).click()
  await expect(panel(page)).toContainText('EXPIRED')
  await expect(panel(page)).toContainText('hết hạn theo giờ máy chủ')
})

test('reconciled uncertain notice stays settled on later failed refreshes', async ({ page }) => {
  const state = await setup(page, [order(0)])
  await openCancellation(page)
  await page.route(ordersPath + '/*/cancel', async route => {
    state.orders['USER-A'][0] = order(0, 'CANCELLED')
    await route.abort()
  })
  await dialog(page).getByRole('button', { name: 'Xác nhận hủy đơn' }).click()
  await expect(panel(page)).toContainText('Đã đối soát với máy chủ. Trạng thái hiện tại: đã hủy.')
  await page.route(ordersPath + '/' + ids[0], route => route.abort(), { times: 1 })
  await panel(page).getByRole('button', { name: 'Làm mới chi tiết' }).click()
  await expect(panel(page).getByRole('alert')).toBeVisible()
  await expect(panel(page)).toContainText('Đã đối soát với máy chủ')
  await expect(panel(page)).not.toContainText('Chưa rõ kết quả hủy')
})
test('offline order detail hides the old status and reads the selected order on reconnect', async ({ page, context }) => {
  const state = await setup(page, [order(0)])
  await page.goto('/#orders/' + ids[0])
  await expect(panel(page)).toContainText('ACTIVE')
  await context.setOffline(true)
  await expect(page.getByTestId('offline-banner')).toBeVisible()
  await expect(panel(page)).toHaveCount(0)
  state.orders['USER-A'][0] = order(0, 'EXPIRED')
  await context.setOffline(false)
  await expect(panel(page)).toContainText('EXPIRED')
})
