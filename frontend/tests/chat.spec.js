import { expect, test } from '@playwright/test'
import { mockDemoCapability, accountButton, respondWithDemoSession, selectDemoUser, sessionRoute } from './helpers/demoAuth.js'
import { randomUUID } from 'node:crypto'

const base = 'http://127.0.0.1:8013/api/v1'
const st02 = { lat: 20.9958, lng: 105.8675 }
const chat = page => page.getByRole('dialog', { name: 'Trợ lý Vinergy' })
const open = page => page.getByRole('button', { name: 'Trợ lý chat' }).click()
const result = (tool, data) => ({ ok: true, tool, data })
const reply = (...tools) => ({ reply: 'Đã xử lý yêu cầu.', tool_results: tools, fallback: null })
const error = (code, message, details = []) => ({ code, message, details })
const submit = async (page, text) => {
  await chat(page).getByLabel('Tin nhắn').fill(text)
  await expect(chat(page).getByRole('button', { name: 'Gửi', exact: true })).toBeEnabled()
  await chat(page).getByLabel('Tin nhắn').press('Enter')
}
const confirm = page => chat(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' })
const confirmed = page => chat(page).getByRole('heading', { name: /Đã xác nhận đơn/ })

async function setup(page) {
  await mockDemoCapability(page)
  const state = { user: 'USER-A', token: randomUUID(), reads: 0, chat: [], writes: [] }
  await page.context().addCookies([{ name: 'vinergy_sid', value: 'fixture-session', url: base, httpOnly: true }])
  await page.route('https://tiles.openfreemap.org/**', r => r.abort())
  await page.route(sessionRoute, async r => {
    if (r.request().method() === 'POST') state.user = r.request().postDataJSON().demo_user
    state.reads++
    await respondWithDemoSession(r, state.user, state.token)
  })
  await page.route('**/api/v1/chat', async r => {
    const req = r.request()
    expect(req.method()).toBe('POST')
    expect((await req.allHeaders()).cookie).toContain('vinergy_sid=fixture-session')
    expect(req.headers()['x-csrf-token']).toBe(state.token)
    const body = req.postDataJSON()
    expect(Object.keys(body).sort()).toEqual(['context', 'message'])
    expect(Object.keys(body.context).sort()).toEqual(['family_code', 'location'])
    state.chat.push(body)
    await state.onChat(r, body)
  })
  await page.route('**/api/v1/reservations', async r => {
    if (r.request().method() === 'GET') {
      return r.fulfill({ json: { is_simulated: true, total: 1, reservations: [state.order] } })
    }
    const headers = r.request().headers()
    expect((await r.request().allHeaders()).cookie).toContain('vinergy_sid=fixture-session')
    expect(headers['x-csrf-token']).toBe(state.token)
    expect(headers['idempotency-key']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    state.writes.push({ key: headers['idempotency-key'], body: r.request().postData() })
    await state.onConfirm(r)
  })
  await page.goto('/')
  await expect(accountButton(page)).toHaveText('minh.nguyen@vinergy.vn')
  await open(page)
  return state
}

async function stationData(request, path, params) {
  const response = await request.get(base + path, { params })
  expect(response.status()).toBe(200)
  return response.json()
}
async function draftFixture(request) {
  const data = await stationData(request, '/stations', { ...st02, service_type: 'SWAPPING', family_code: 'FAM_A' })
  const station = data.stations.find(s => s.booking_eligible)
  const { station_id, name, area_label, coordinates, distance_km, distance_display } = station
  return { draft_id: randomUUID(), status: 'OPEN', station: { station_id, name, area_label, coordinates, distance_km, distance_display },
    family_code: 'FAM_A', quantity: 1, hold_minutes: 15, available_batteries: station.available_batteries_by_family.FAM_A,
    created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 300000).toISOString(), reservation_id: null }
}
function orderFor(draft) {
  const { distance_km, distance_display, ...station } = draft.station
  return { reservation_id: randomUUID(), draft_id: draft.draft_id, family_code: draft.family_code, quantity: 1,
    station, status: 'ACTIVE', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 900000).toISOString(),
    cancelled_at: null, expired_at: null }
}
async function renderDraft(page, state, draft) {
  state.onChat = r => r.fulfill({ json: reply(result('prepare_reservation_draft', { is_simulated: true, draft })) })
  await submit(page, 'Đặt giúp tôi 1 pin ở trạm gần nhất.')
  await expect(chat(page).getByRole('article').last()).toContainText(draft.draft_id)
}

test('offline invalidates chat inventory and unsubmitted drafts across reconnection', async ({ page, request, context }) => {
  const state = await setup(page)
  const params = { lat: 21.005, lng: 105.8435, family_code: 'FAM_A', service_type: 'SWAPPING' }
  const data = await stationData(request, '/stations', params)
  state.onChat = route => route.fulfill({ json: reply(result('search_stations', data)) })
  await submit(page, 'Tìm trạm đổi pin.')
  const row = chat(page).getByTestId('chat-station-row-ST-01')
  await expect(row).toContainText('6 pin khả dụng')
  await renderDraft(page, state, await draftFixture(request))
  await expect(confirm(page)).toBeEnabled()

  await chat(page).getByLabel('Tin nhắn').fill('Tìm lại trạm đổi pin.')
  await context.setOffline(true)
  await expect(chat(page).getByRole('button', { name: 'Gửi' })).toBeDisabled()
  await expect(row).toHaveCount(0)
  await expect(confirm(page)).toHaveCount(0)

  await context.setOffline(false)
  await expect(chat(page)).toContainText('Dữ liệu trạm đã cũ')
  await expect(row).toHaveCount(0)
  await expect(confirm(page)).toHaveCount(0)
  const stations = data.stations.map(station => station.station_id === 'ST-01' ? {
    ...station, available_batteries_by_family: { ...station.available_batteries_by_family, FAM_A: 0 },
    booking_eligible: false, ineligibility_reason: 'OUT_OF_STOCK',
  } : station)
  state.onChat = route => route.fulfill({ json: reply(result('search_stations', { ...data, stations })) })
  await submit(page, 'Tìm lại trạm đổi pin.')
  await expect(row).toContainText('0 pin khả dụng')
  expect(state.writes).toHaveLength(0)
})

test('Target A · clarify both fields, resume original radius, inspect fresh FastAPI detail', async ({ page, request }) => {
  const s = await setup(page)
  const pane = chat(page)
  await pane.locator('summary').click()
  await pane.getByLabel('Vĩ độ').fill('')
  await pane.getByRole('combobox', { name: 'Loại pin', exact: true }).selectOption('')
  const message = 'Tìm trạm đổi pin gần tôi trong bán kính 2 km.'
  s.onChat = async (r, body) => {
    const ctx = body.context
    if (!ctx.location) {
      expect(ctx).toEqual({ location: null, family_code: null })
      return r.fulfill({ json: reply({ tool: 'search_stations', ok: false, error: error('LOCATION_REQUIRED',
        'Cần vị trí và nhóm pin.', ['location', 'family_code'].map(field => ({ field, reason: 'REQUIRED', message: 'Cần bổ sung.' }))) }) })
    }
    expect(ctx).toEqual({ location: { lat: 21.005, lng: 105.8435 }, family_code: 'FAM_A' })
    const params = { ...ctx.location, family_code: ctx.family_code }
    if (body.message === message) return r.fulfill({ json: reply(result('search_stations',
      await stationData(request, '/stations', { ...params, service_type: 'SWAPPING', radius_km: 2 }))) })
    expect(body.message).toContain('ST-05')
    return r.fulfill({ json: reply(result('get_station_detail', await stationData(request, '/stations/ST-05', params))) })
  }
  await submit(page, message)
  const resume = pane.getByRole('button', { name: 'Tiếp tục yêu cầu' })
  await expect(resume).toBeDisabled()
  await pane.getByRole('button', { name: 'Chọn Hai Bà Trưng' }).click()
  await pane.getByRole('combobox', { name: 'Loại pin', exact: true }).selectOption('FAM_A')
  await resume.click()
  const row = pane.getByTestId('chat-station-row-ST-05')
  await expect(row).toContainText('0 pin khả dụng')
  await row.getByRole('button', { name: 'Xem chi tiết' }).click()
  const detail = pane.getByTestId('station-detail-chat-card-ST-05')
  await expect(detail).toContainText('Hết pin khả dụng')
  await expect(detail.getByRole('button', { name: /Tạo bản nháp/ })).toHaveCount(0)
  expect(s.writes).toHaveLength(0)
  await page.keyboard.press('Escape')
  await expect(pane).toBeHidden()
  await open(page)
  await expect(detail).toBeVisible()
})

test('Target B · CONV-01 to explicit confirmation and authoritative order deep link', async ({ page, request }) => {
  const s = await setup(page)
  await chat(page).locator('summary').click()
  await chat(page).getByLabel('Vĩ độ').fill(String(st02.lat))
  await chat(page).getByLabel('Kinh độ').fill(String(st02.lng))
  const draft = await draftFixture(request)
  expect(draft.station.station_id).toBe('ST-03')
  s.onChat = async (r, body) => {
    expect(body.context.location).toEqual(st02)
    return r.fulfill({ json: reply(result('search_stations', await stationData(request, '/stations',
      { ...st02, family_code: 'FAM_A', service_type: 'CHARGING' }))) })
  }
  await submit(page, 'Tìm giúp tôi trạm sạc gần tôi nhất.')
  const charging = chat(page).getByTestId('chat-station-row-ST-02')
  await expect(charging).toContainText('0.0 km')
  await expect(charging.getByRole('button', { name: /đặt|nháp/i })).toHaveCount(0)
  await renderDraft(page, s, draft)
  expect(s.writes).toHaveLength(0)
  let release
  const gate = new Promise(resolve => { release = resolve })
  s.order = orderFor(draft)
  s.onConfirm = async r => {
    await gate
    return r.fulfill({ status: 201, json: { is_simulated: true, reservation: s.order } })
  }
  await confirm(page).evaluate(el => { el.click(); el.click() })
  await expect(chat(page)).toContainText('Đang gửi xác nhận')
  await expect(confirmed(page)).toHaveCount(0)
  release()
  await expect(confirmed(page)).toContainText(s.order.reservation_id)
  expect(s.writes).toHaveLength(1)
  expect(JSON.parse(s.writes[0].body)).toEqual({ draft_id: draft.draft_id, station_id: 'ST-03', family_code: 'FAM_A', quantity: 1 })
  await page.route('**/reservations/' + s.order.reservation_id, r => r.fulfill({ json: { is_simulated: true,
    reservation: { ...s.order, status: 'CANCELLED', cancelled_at: new Date().toISOString() } } }))
  await chat(page).getByRole('link', { name: 'Xem đơn của tôi' }).click()
  await expect(page).toHaveURL(new RegExp('#orders/' + s.order.reservation_id + '$'))
  await expect(page.getByRole('region', { name: 'Chi tiết đơn đặt pin' })).toContainText('CANCELLED')
})

for (const fault of ['lost response', 'missing ID', 'mismatched draft', '200 without replay header', 'timeout']) {
  test(fault + ' · reconcile identical frozen request after reopening', async ({ page, request, context }) => {
    const s = await setup(page)
    const draft = await draftFixture(request)
    const order = orderFor(draft)
    await renderDraft(page, s, draft)
    let release
    const gate = new Promise(resolve => { release = resolve })
    s.onConfirm = async r => {
      if (s.writes.length > 1) return r.fulfill({ status: 200, headers: { 'Idempotent-Replayed': 'true',
        'Access-Control-Expose-Headers': 'Idempotent-Replayed' },
        json: { is_simulated: true, reservation: order } })
      if (fault === 'lost response') return r.abort('connectionreset')
      if (fault === 'timeout') { await gate; return r.abort().catch(() => {}) }
      const reservation = { ...order }
      if (fault === 'missing ID') delete reservation.reservation_id
      if (fault === 'mismatched draft') reservation.draft_id = randomUUID()
      return r.fulfill({ status: fault.startsWith('200') ? 200 : 201, json: { is_simulated: true, reservation } })
    }
    if (fault === 'timeout') await page.clock.install()
    await confirm(page).click()
    if (fault === 'timeout') {
      await expect.poll(() => s.writes.length).toBe(1)
      await page.clock.fastForward(16000)
      release()
    }
    await expect(chat(page)).toContainText('Chưa rõ kết quả')
    await expect(confirmed(page)).toHaveCount(0)
    if (fault === 'lost response') {
      await context.setOffline(true)
      await expect(chat(page).getByRole('button', { name: 'Đối soát bằng khóa cũ' })).toBeDisabled()
      await context.setOffline(false)
    }
    await page.keyboard.press('Escape')
    if (fault === 'lost response') {
      await page.reload()
      await expect(accountButton(page)).toHaveText('minh.nguyen@vinergy.vn')
    }
    await open(page)
    await chat(page).getByRole('button', { name: 'Đối soát bằng khóa cũ' }).click()
    await expect(confirmed(page)).toContainText(order.reservation_id)
    expect(s.writes).toHaveLength(2)
    expect(s.writes[1]).toEqual(s.writes[0])
  })
}

test('superseded, expired and stock-conflicted cards cannot confirm', async ({ page, request }) => {
  const s = await setup(page)
  const first = await draftFixture(request)
  await renderDraft(page, s, first)
  const expired = { ...first, draft_id: randomUUID(), expires_at: new Date(Date.now() - 1000).toISOString() }
  await renderDraft(page, s, expired)
  await expect(chat(page)).toContainText('đã bị thay thế')
  await expect(chat(page)).toContainText('đã hết hạn')
  await expect(confirm(page)).toHaveCount(0)
  await renderDraft(page, s, { ...first, draft_id: randomUUID() })
  s.onConfirm = r => r.fulfill({ status: 409, json: { error: error('STATION_NOT_ELIGIBLE', 'Trạm hết pin.',
    [{ field: 'station_id', reason: 'OUT_OF_STOCK', message: 'Pin cuối vừa được giữ.' }]) } })
  await confirm(page).click()
  await expect(chat(page)).toContainText('Pin cuối vừa được giữ.')
  await expect(confirm(page)).toHaveCount(0)
  await expect(confirmed(page)).toHaveCount(0)
})

test('invalid tool, ungrounded prose, unavailable and CSRF failures have safe controls at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const s = await setup(page)
  for (const response of [
    { json: reply(result('confirm_reservation', {})) },
    { json: reply(result('prepare_reservation_draft', { is_simulated: true, draft: { quantity: 2 } })) },
    { json: { ...reply(), fallback: 'MANUAL_FORM' } },
    { status: 404, json: { detail: 'Not Found' } },
    { status: 429, json: { fallback: 'MANUAL_FORM', error: error('RATE_LIMITED', 'Vui lòng chờ.') } },
    { status: 504, json: { fallback: 'MANUAL_FORM', error: error('UPSTREAM_TIMEOUT', 'Hết giờ.') } },
    { status: 403, json: { error: error('CSRF_INVALID', 'Làm mới phiên.') } },
  ]) {
    const n = await chat(page).getByTestId('manual-form-fallback-card').count()
    s.onChat = r => r.fulfill(response)
    await submit(page, 'Tìm trạm')
    await expect(chat(page).getByTestId('manual-form-fallback-card')).toHaveCount(n + 1)
  }
  await chat(page).getByRole('button', { name: 'Làm mới phiên' }).click()
  await expect.poll(() => s.reads).toBeGreaterThan(1)
  s.onChat = r => r.fulfill({ json: { reply: 'Đặt pin thành công tại trạm INVENTED.', tool_results: [], fallback: null } })
  await submit(page, 'Tìm trạm')
  await expect(chat(page)).toContainText('Bạn muốn tìm trạm sạc hay trạm đổi pin?')
  await expect(chat(page)).not.toContainText('INVENTED')
  expect(await chat(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy()
  await chat(page).getByRole('button', { name: 'Chuyển sang biểu mẫu thủ công' }).last().click()
  await expect(page.locator('#family')).toHaveValue('FAM_A')
  expect(s.writes).toHaveLength(0)
})

test('session expiry, cancellation and user switch discard private turns and late replies', async ({ page }) => {
  const s = await setup(page)
  let release
  const gate = new Promise(resolve => { release = resolve })
  s.onChat = async r => { await gate; await r.fulfill({ json: reply() }).catch(() => {}) }
  await submit(page, 'Yêu cầu riêng USER-A')
  await expect(chat(page).getByRole('button', { name: 'Gửi', exact: true })).toHaveCount(0)
  await expect(chat(page).getByRole('button', { name: 'Dừng chờ', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await selectDemoUser(page, 'USER-B')
  await open(page)
  release()
  await expect(chat(page)).not.toContainText('Yêu cầu riêng')
  s.onChat = r => r.fulfill({ status: 401, json: { error: error('SESSION_EXPIRED', 'Phiên hết hạn.') } })
  await submit(page, 'Tìm trạm')
  await expect(chat(page)).toContainText('Phiên đăng nhập không còn hiệu lực')
  await expect(chat(page).getByRole('button', { name: 'Gửi', exact: true })).toBeDisabled()
})

test('CSRF recovery and an in-progress replay keep the same write and respect Retry-After', async ({ page, request }) => {
  const s = await setup(page)
  const draft = await draftFixture(request)
  const order = orderFor(draft)
  await renderDraft(page, s, draft)
  s.onConfirm = r => {
    if (s.writes.length === 1) return r.fulfill({ status: 403,
      json: { error: error('CSRF_INVALID', 'Token không còn hiệu lực.'), request_id: 'req_test' } })
    if (s.writes.length === 2) return r.fulfill({ status: 409, headers: { 'Retry-After': '1',
      'Access-Control-Expose-Headers': 'Retry-After' },
      json: { error: error('REQUEST_IN_PROGRESS', 'Đang xử lý.'), request_id: 'req_test' } })
    return r.fulfill({ status: 200, headers: { 'Idempotent-Replayed': 'true', 'Access-Control-Expose-Headers': 'Idempotent-Replayed' },
      json: { is_simulated: true, reservation: order } })
  }
  await confirm(page).click()
  await expect(chat(page)).toContainText('Token không còn hiệu lực.')
  s.token = randomUUID()
  await chat(page).getByRole('button', { name: 'Làm mới phiên', exact: true }).click()
  const retry = chat(page).getByRole('button', { name: 'Đối soát bằng khóa cũ' })
  await retry.click()
  await expect(chat(page)).toContainText('Đang xử lý.')
  await expect(retry).toBeDisabled()
  await retry.click()
  await expect(confirmed(page)).toContainText(order.reservation_id)
  expect(s.writes).toEqual([s.writes[0], s.writes[0], s.writes[0]])
})

test('charging ports, multiple batteries and family changes never leave an obsolete approval', async ({ page, request }) => {
  const s = await setup(page)
  const draft = await draftFixture(request)
  await renderDraft(page, s, draft)
  await chat(page).locator('summary').click()
  await chat(page).getByRole('combobox', { name: 'Loại pin' }).selectOption('FAM_B')
  await expect(confirm(page)).toHaveCount(0)
  await submit(page, 'Đặt giúp tôi 2 viên pin.')
  await expect(chat(page).getByRole('button', { name: 'Đồng ý tạo bản nháp 1 pin' })).toBeVisible()
  await submit(page, 'Giữ giúp tôi một cổng sạc trong bán kính 0.5 km.')
  await expect(chat(page)).toContainText('Trạm sạc chỉ hỗ trợ tra cứu')
  await expect(confirm(page)).toHaveCount(0)
  await chat(page).getByRole('button', { name: 'Mở biểu mẫu thủ công' }).last().click()
  await expect(page.locator('#family')).toHaveValue('FAM_B')
  await expect(page.locator('#radius')).toHaveValue('0.5')
  await expect(page.locator('input[value=CHARGING]')).toBeChecked()
  expect(s.writes).toHaveLength(0)
})

test('a valid draft remains confirmable after a recovered tool error', async ({ page, request }) => {
  const s = await setup(page)
  const draft = await draftFixture(request)
  s.onChat = r => r.fulfill({ json: reply(
    { ok: false, tool: 'prepare_reservation_draft', error: error('INVALID_INPUT', 'Thiếu tham số.') },
    result('prepare_reservation_draft', { is_simulated: true, draft }),
  ) })
  await submit(page, 'Đặt giúp tôi 1 pin ở trạm gần nhất.')
  await expect(confirm(page)).toBeEnabled()
  await expect(chat(page).getByRole('region', { name: 'Làm rõ yêu cầu' })).toHaveCount(0)
  await expect(chat(page).getByTestId('manual-form-fallback-card')).toHaveCount(0)
  expect(s.writes).toHaveLength(0)
})


for (const source of ['reply', 'tool error']) {
  test(`an ambiguous booking offers a nearest-station choice from a ${source}`, async ({ page }) => {
    const s = await setup(page)
    const question = 'Bạn muốn chuẩn bị bản nháp tại trạm nào, hay tại trạm gần nhất đủ điều kiện?'
    const toolResults = source === 'reply' ? [] : [
      { ok: false, tool: 'prepare_reservation_draft', error: error('INVALID_INPUT', question) },
    ]
    s.onChat = r => r.fulfill({ json: { reply: question, tool_results: toolResults, fallback: null } })
    await submit(page, 'Đặt giúp tôi 1 pin.')
    const nearest = chat(page).getByRole('button', { name: 'Chọn trạm đủ điều kiện gần nhất' })
    await expect(nearest).toBeVisible()
    await nearest.click()
    await expect.poll(() => s.chat.length).toBe(2)
    expect(s.chat[1].message).toContain('trạm đổi pin đủ điều kiện gần nhất')
    expect(s.writes).toHaveLength(0)
  })
}

test('the server one-battery clarification offers an explicit correction', async ({ page }) => {
  const s = await setup(page)
  s.onChat = r => r.fulfill({ json: {
    reply: 'Each reservation is for one battery. Would you like a draft for one?',
    tool_results: [], fallback: null,
  } })
  await submit(page, 'Please book two FAM_A batteries at ST-01.')
  const chooseOne = chat(page).getByRole('button', { name: 'Đồng ý tạo bản nháp 1 pin' })
  await expect(chooseOne).toBeVisible()
  await chooseOne.click()
  await expect.poll(() => s.chat.length).toBe(2)
  expect(s.chat[1].message).toContain('Tôi đổi số lượng thành đúng 1 pin.')
  expect(s.writes).toHaveLength(0)
})

test('the user can wait past 65 seconds for a server-controlled chat turn', async ({ page }) => {
  const s = await setup(page)
  await page.clock.install()
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  s.onChat = async r => {
    await pending
    await r.fulfill({ json: { reply: 'Bạn muốn tìm trạm sạc hay trạm đổi pin?', tool_results: [], fallback: null } })
  }

  try {
    await submit(page, 'Tìm trạm gần tôi')
    await expect.poll(() => s.chat.length).toBe(1)
    await page.clock.fastForward(66000)
    await expect(chat(page).getByRole('button', { name: 'Dừng chờ' })).toBeVisible()
  } finally {
    finish()
  }
  await expect(chat(page)).toContainText('Bạn muốn tìm trạm sạc hay trạm đổi pin?')
})
