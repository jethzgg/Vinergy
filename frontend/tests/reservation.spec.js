import { test, expect } from '@playwright/test'

const card = (page, id) => page.locator('#station-list').getByRole('button', { name: new RegExp(id) })
const dialog = (page) => page.getByRole('dialog')
const styleUrl = 'https://tiles.openfreemap.org/styles/liberty'

const DRAFT_UUID = '9a7e3c52-1f4b-4d8a-b6c2-0e5f7a9b1d34'
const ORDER_UUID = '3c9d1e7a-2b5f-4a8c-9d0e-1f2a3b4c5d6e'
const CSRF_TOKEN = 'csrf_test_token_222'

const sampleDraft = (overrides = {}) => ({
  draft_id: DRAFT_UUID,
  status: 'OPEN',
  station: {
    station_id: 'ST-01',
    name: 'Vinergy Demo Station 01',
    area_label: 'Hai Ba Trung demo area',
    coordinates: { lat: 21.005, lng: 105.8435 },
    distance_km: null,
    distance_display: null,
  },
  family_code: 'FAM_A',
  quantity: 1,
  available_batteries: 6,
  hold_minutes: 25,
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
  reservation_id: null,
  ...overrides,
})

const sampleReservation = (overrides = {}) => ({
  reservation_id: ORDER_UUID,
  status: 'ACTIVE',
  draft_id: DRAFT_UUID,
  station: {
    station_id: 'ST-01',
    name: 'Vinergy Demo Station 01',
    area_label: 'Hai Ba Trung demo area',
    coordinates: { lat: 21.005, lng: 105.8435 },
  },
  family_code: 'FAM_A',
  quantity: 1,
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 25 * 60 * 1000).toISOString(),
  cancelled_at: null,
  expired_at: null,
  ...overrides,
})

test.beforeEach(async ({ page }) => {
  await page.route(styleUrl, (route) => route.abort())
  await page.route('**/api/v1/demo-session', async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        session: { demo_user: 'USER-A', expires_at: new Date(Date.now() + 3600_000).toISOString() },
        csrf_token: CSRF_TOKEN,
      },
    })
  })
})

test('AE-09 creates no order before confirmation and displays server hold_minutes (25 min)', async ({ page }) => {
  let confirmCalls = 0
  await page.route('**/api/v1/reservation-drafts', async (route) => {
    const body = route.request().postDataJSON()
    expect(body).toEqual({ family_code: 'FAM_A', quantity: 1, station_id: 'ST-01' })
    expect(route.request().headers()['x-csrf-token']).toBe(CSRF_TOKEN)
    await route.fulfill({ status: 201, json: { is_simulated: true, draft: sampleDraft({ hold_minutes: 25 }) } })
  })
  await page.route('**/api/v1/reservations', async (route) => {
    confirmCalls += 1
    await route.fulfill({ status: 201, json: { is_simulated: true, reservation: sampleReservation() } })
  })

  await page.goto('/')
  await card(page, 'ST-01').click()
  await dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ }).click()

  await expect(dialog(page)).toContainText('Bản nháp chưa giữ tồn kho')
  await expect(dialog(page)).toContainText('ST-01')
  await expect(dialog(page)).toContainText('FAM_A')
  await expect(dialog(page)).toContainText('1 pin')
  await expect(dialog(page)).toContainText('25 phút')
  expect(confirmCalls).toBe(0)

  await dialog(page).getByRole('button', { name: 'Quay lại' }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect(confirmCalls).toBe(0)
})

test('an unsubmitted manual draft needs new stock after a connection loss', async ({ page, context }) => {
  let availableBatteries = 6
  let writes = 0
  await page.route('**/api/v1/reservation-drafts', route => route.fulfill({
    status: 201, json: { is_simulated: true, draft: sampleDraft({ available_batteries: availableBatteries }) },
  }))
  await page.route('**/api/v1/reservations', route => {
    writes += 1
    return route.abort()
  })

  await page.goto('/')
  await card(page, 'ST-01').click()
  await dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ }).click()
  const confirm = dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' })
  await expect(dialog(page)).toContainText('6 pin khả dụng')
  await expect(confirm).toBeEnabled()

  await context.setOffline(true)
  await expect(confirm).toBeDisabled()
  await expect(dialog(page)).not.toContainText('6 pin khả dụng')
  availableBatteries = 2
  await context.setOffline(false)
  await expect(confirm).toBeDisabled()
  await dialog(page).getByRole('button', { name: 'Tạo bản nháp mới' }).click()
  await expect(dialog(page)).toContainText('2 pin khả dụng')
  await expect(confirm).toBeEnabled()
  expect(writes).toBe(0)
})

test('AE-10 sends exact v2.2 4-field confirm payload and opens backend-created order', async ({ page }) => {
  let capturedConfirm = null
  let capturedHeaders = null

  await page.route('**/api/v1/reservation-drafts', async (route) => {
    await route.fulfill({ status: 201, json: { is_simulated: true, draft: sampleDraft() } })
  })
  await page.route('**/api/v1/reservations', async (route) => {
    capturedConfirm = route.request().postDataJSON()
    capturedHeaders = route.request().headers()
    await route.fulfill({
      status: 201,
      headers: {
        Location: `/api/v1/reservations/${ORDER_UUID}`,
        'Access-Control-Expose-Headers': 'Location, Idempotent-Replayed, Retry-After',
      },
      json: { is_simulated: true, reservation: sampleReservation() },
    })
  })

  await page.goto('/')
  await card(page, 'ST-01').click()
  await dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ }).click()
  await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()

  expect(capturedConfirm).toEqual({
    draft_id: DRAFT_UUID,
    station_id: 'ST-01',
    family_code: 'FAM_A',
    quantity: 1,
  })
  expect(capturedConfirm.draft_revision).toBeUndefined()
  expect(capturedHeaders['idempotency-key']).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  )
  expect(capturedHeaders['x-csrf-token']).toBe(CSRF_TOKEN)

  await expect(dialog(page)).toContainText('Đơn đặt pin đã được tạo')
  await expect(dialog(page)).toContainText(ORDER_UUID)
  await expect(dialog(page)).toContainText('ACTIVE')
  await expect(dialog(page)).toContainText('ST-01')
  await expect(dialog(page).getByRole('link', { name: /Chỉ đường/ })).toHaveAttribute(
    'href',
    /21\.005%2C105\.8435/,
  )
  const saved = sampleReservation()
  await page.route('**/api/v1/reservations', route => route.fulfill({
    json: { is_simulated: true, query: { status: null }, total: 1, reservations: [saved] },
  }))
  await page.route('**/api/v1/reservations/' + ORDER_UUID, route => route.fulfill({
    json: { is_simulated: true, reservation: saved },
  }))
  await dialog(page).getByRole('button', { name: 'Xem đơn của tôi' }).click()
  const detail = page.getByRole('region', { name: 'Chi tiết đơn đặt pin' })
  await expect(detail).toContainText(ORDER_UUID)
  await expect(detail).toContainText('ACTIVE')
})

test('AE-10 / AE-13 reports changed stock accurately and offers nearest eligible station', async ({ page }) => {
  let draftBodies = []
  await page.route('**/api/v1/reservation-drafts', async (route) => {
    const body = route.request().postDataJSON()
    draftBodies.push(body)
    if (body.nearest) {
      await route.fulfill({
        status: 201,
        json: {
          is_simulated: true,
          draft: sampleDraft({
            station: {
              station_id: 'ST-03',
              name: 'Vinergy Demo Station 03',
              area_label: 'Hai Ba Trung demo area',
              coordinates: { lat: 21.0115, lng: 105.8492 },
              distance_km: 0.934,
              distance_display: '0.9 km',
            },
            available_batteries: 8,
          }),
        },
      })
      return
    }
    await route.fulfill({ status: 201, json: { is_simulated: true, draft: sampleDraft() } })
  })
  await page.route('**/api/v1/reservations', async (route) => {
    await route.fulfill({
      status: 409,
      json: {
        error: {
          code: 'STATION_NOT_ELIGIBLE',
          message: 'Trạm không còn đủ điều kiện đặt pin.',
          details: [{ field: 'station_id', reason: 'OUT_OF_STOCK', message: 'Trạm đã hết pin FAM_A khả dụng.' }],
        },
      },
    })
  })

  await page.goto('/')
  await card(page, 'ST-01').click()
  await dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ }).click()
  await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()

  await expect(dialog(page).getByRole('alert')).toContainText('Trạm không còn đủ điều kiện đặt pin')
  await expect(dialog(page).getByRole('alert')).toContainText('hết pin FAM_A')
  await expect(dialog(page)).not.toContainText('Đơn đặt pin đã được tạo')

  await dialog(page).getByRole('button', { name: 'Tìm trạm gần nhất còn pin' }).click()
  await expect(dialog(page)).toContainText('ST-03')
  await expect(dialog(page)).toContainText('0.9 km')
  expect(draftBodies.at(-1).nearest).toEqual({ lat: 21.005, lng: 105.8435, radius_km: 2 })
})

test('AE-11 / AE-21 reconciles a lost confirmation across reconnect and transient retry failures', async ({ page, context }) => {
  const attempts = []
  await page.route('**/api/v1/reservation-drafts', async (route) => {
    await route.fulfill({ status: 201, json: { is_simulated: true, draft: sampleDraft() } })
  })
  await page.route('**/api/v1/reservations', async (route) => {
    attempts.push({
      key: route.request().headers()['idempotency-key'],
      body: route.request().postDataJSON(),
    })
    if (attempts.length === 1) {
      await route.abort('failed')
      return
    }
    if (attempts.length === 2) {
      await route.fulfill({ status: 503, body: 'Service unavailable' })
      return
    }
    if (attempts.length === 3) {
      await route.fulfill({ status: 403, json: { error: { code: 'CSRF_INVALID', message: 'Cần làm mới phiên.' } } })
      return
    }
    await route.fulfill({
      status: 200,
      headers: {
        'Idempotent-Replayed': 'true',
        'Access-Control-Expose-Headers': 'Idempotent-Replayed',
      },
      json: { is_simulated: true, reservation: sampleReservation() },
    })
  })

  await page.goto('/')
  await card(page, 'ST-01').click()
  await dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ }).click()
  await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()

  await expect(dialog(page).getByRole('alert')).toContainText('Chưa rõ kết quả xác nhận')
  await expect(dialog(page).getByRole('button', { name: 'Kiểm tra Đơn của tôi' })).toBeVisible()
  const reconcile = dialog(page).getByRole('button', { name: 'Đối soát bằng khóa cũ' })
  await context.setOffline(true)
  await expect(reconcile).toBeDisabled()
  await context.setOffline(false)
  await expect(dialog(page).getByRole('button', { name: 'Tạo bản nháp mới' })).toHaveCount(0)
  await reconcile.click()
  await expect(dialog(page).getByRole('alert')).toContainText('503')
  await expect(dialog(page).getByRole('button', { name: 'Tạo bản nháp mới' })).toHaveCount(0)
  await reconcile.click()
  await dialog(page).getByRole('button', { name: 'Làm mới phiên' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Phiên demo đã được làm mới')
  await expect(dialog(page).getByRole('button', { name: 'Tạo bản nháp mới' })).toHaveCount(0)
  await reconcile.click()

  await expect(dialog(page)).toContainText('Đơn đặt pin đã được tạo')
  expect(attempts).toEqual(Array(4).fill(attempts[0]))
  await expect(dialog(page)).toContainText('Idempotent-Replayed: true')
  await expect(dialog(page)).toContainText(ORDER_UUID)
})

test('AE-17 reports DRAFT_EXPIRED and AE-23f recovers from 401 SESSION_REQUIRED', async ({ page }) => {
  let authed = false
  await page.unroute('**/api/v1/demo-session')
  await page.route('**/api/v1/demo-session', async (route) => {
    if (route.request().method() === 'POST') {
      authed = true
      await route.fulfill({
        status: 201,
        json: {
          session: { demo_user: 'USER-A', expires_at: new Date(Date.now() + 3600_000).toISOString() },
          csrf_token: CSRF_TOKEN,
        },
      })
      return
    }
    await route.fulfill({
      status: 401,
      json: { error: { code: 'SESSION_REQUIRED', message: 'Vui lòng chọn người dùng demo.', details: [] } },
    })
  })

  let draftCount = 0
  await page.route('**/api/v1/reservation-drafts', async (route) => {
    if (!authed) {
      await route.fulfill({
        status: 401,
        json: { error: { code: 'SESSION_REQUIRED', message: 'Vui lòng chọn người dùng demo.', details: [] } },
      })
      return
    }
    draftCount += 1
    await route.fulfill({ status: 201, json: { is_simulated: true, draft: sampleDraft() } })
  })

  await page.route('**/api/v1/reservations', async (route) => {
    await route.fulfill({
      status: 409,
      json: {
        error: {
          code: 'DRAFT_STALE',
          message: 'Bản nháp đã quá hạn xác nhận.',
          details: [{ field: 'draft_id', reason: 'DRAFT_EXPIRED', message: 'Bản nháp đã quá hạn.' }],
        },
      },
    })
  })

  await page.goto('/')
  await card(page, 'ST-01').click()
  await dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ }).click()

  await expect(dialog(page).getByRole('alert')).toContainText('Cần chọn người dùng demo')
  await dialog(page).getByRole('button', { name: 'Đăng nhập demo USER-A' }).click()
  await expect(dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' })).toBeVisible()
  expect(draftCount).toBeGreaterThanOrEqual(1)
  const countBeforeRefresh = draftCount

  await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Bản nháp đã quá hạn xác nhận')
  await expect(dialog(page).getByRole('button', { name: 'Đóng biểu mẫu đặt pin' })).toBeFocused()
  await dialog(page).getByRole('button', { name: 'Tạo bản nháp mới' }).click()
  await expect(dialog(page).getByRole('alert')).toHaveCount(0)
  expect(draftCount).toBeGreaterThan(countBeforeRefresh)
})

test('403 CSRF_INVALID refreshes session token and 409 REQUEST_IN_PROGRESS honors Retry-After', async ({ page }) => {
  let csrf = 'csrf_old_token'
  const confirmCalls = []

  await page.unroute('**/api/v1/demo-session')
  await page.route('**/api/v1/demo-session', async (route) => {
    csrf = 'csrf_refreshed_token'
    await route.fulfill({
      status: 200,
      json: {
        session: { demo_user: 'USER-A', expires_at: new Date(Date.now() + 3600_000).toISOString() },
        csrf_token: csrf,
      },
    })
  })
  await page.route('**/api/v1/reservation-drafts', async (route) => {
    await route.fulfill({ status: 201, json: { is_simulated: true, draft: sampleDraft() } })
  })
  await page.route('**/api/v1/reservations', async (route) => {
    const callIndex = confirmCalls.length
    confirmCalls.push({
      csrf: route.request().headers()['x-csrf-token'],
      key: route.request().headers()['idempotency-key'],
      body: route.request().postDataJSON(),
    })
    if (callIndex === 0) {
      await route.fulfill({
        status: 403,
        json: { error: { code: 'CSRF_INVALID', message: 'Mã CSRF không hợp lệ.', details: [] } },
      })
      return
    }
    if (callIndex === 1) {
      await route.fulfill({
        status: 409,
        headers: { 'Retry-After': '1', 'Access-Control-Expose-Headers': 'Retry-After' },
        json: { error: { code: 'REQUEST_IN_PROGRESS', message: 'Yêu cầu đang xử lý.', details: [] } },
      })
      return
    }
    await route.fulfill({
      status: 200,
      headers: { 'Idempotent-Replayed': 'true', 'Access-Control-Expose-Headers': 'Idempotent-Replayed' },
      json: { is_simulated: true, reservation: sampleReservation() },
    })
  })

  await page.goto('/')
  await card(page, 'ST-01').click()
  await dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ }).click()
  await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()

  // 403 CSRF_INVALID -> refresh session -> resubmit with refreshed CSRF token
  await expect(dialog(page).getByRole('alert')).toContainText('Mã bảo vệ phiên không hợp lệ')
  await dialog(page).getByRole('button', { name: 'Làm mới phiên' }).click()
  await expect(dialog(page).getByRole('alert')).toHaveCount(0)

  // 409 REQUEST_IN_PROGRESS with Retry-After: 1 -> reconcile with exact same key & body
  await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Yêu cầu xác nhận đang được xử lý')
  await expect(dialog(page).getByRole('alert')).toContainText('thử lại sau 1 giây')
  await dialog(page).getByRole('button', { name: 'Đối soát bằng khóa cũ' }).click()

  await expect.poll(() => confirmCalls.length).toBe(3)
  expect(confirmCalls[1].csrf).toBe('csrf_refreshed_token')
  expect(confirmCalls[2].key).toBe(confirmCalls[1].key)
  expect(confirmCalls[2].body).toEqual(confirmCalls[1].body)
  await expect(dialog(page)).toContainText('Đơn đặt pin đã được tạo')
})

test('truncated 201 JSON triggers UNKNOWN_OUTCOME and switching user on 401 creates a new draft', async ({ page }) => {
  const SECOND_DRAFT_UUID = '11111111-2222-4333-8444-555555555555'
  let activeUser = 'USER-A'
  let draftCalls = 0
  let confirmCalls = 0

  await page.unroute('**/api/v1/demo-session')
  await page.route('**/api/v1/demo-session', async (route) => {
    if (route.request().method() === 'POST') {
      activeUser = route.request().postDataJSON().demo_user
    }
    await route.fulfill({
      status: 200,
      json: {
        session: { demo_user: activeUser, expires_at: new Date(Date.now() + 3600_000).toISOString() },
        csrf_token: `csrf_${activeUser}`,
      },
    })
  })
  await page.route('**/api/v1/reservation-drafts', async (route) => {
    draftCalls += 1
    const id = activeUser === 'USER-B' ? SECOND_DRAFT_UUID : DRAFT_UUID
    await route.fulfill({ status: 201, json: { is_simulated: true, draft: sampleDraft({ draft_id: id }) } })
  })
  await page.route('**/api/v1/reservations', async (route) => {
    confirmCalls += 1
    if (confirmCalls === 1) {
      await route.fulfill({
        status: 401,
        json: { error: { code: 'SESSION_EXPIRED', message: 'Phiên demo đã hết hạn.', details: [] } },
      })
      return
    }
    if (confirmCalls === 2) {
      // Truncated / malformed JSON on 201 response
      await route.fulfill({ status: 201, contentType: 'application/json', body: '{"is_simulated":true,' })
      return
    }
    expect(route.request().postDataJSON().draft_id).toBe(SECOND_DRAFT_UUID)
    await route.fulfill({
      status: 200,
      headers: { 'Idempotent-Replayed': 'true', 'Access-Control-Expose-Headers': 'Idempotent-Replayed' },
      json: { is_simulated: true, reservation: sampleReservation({ draft_id: SECOND_DRAFT_UUID }) },
    })
  })

  await page.goto('/')
  await card(page, 'ST-01').click()
  await dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ }).click()
  await expect(dialog(page)).toContainText(DRAFT_UUID)
  const draftsBeforeSwitch = draftCalls

  // Confirm hits 401 SESSION_EXPIRED -> switch from USER-A to USER-B -> must create a fresh draft
  await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Phiên demo đã hết hạn')
  await dialog(page).getByRole('button', { name: 'USER-B', exact: true }).click()
  await expect(dialog(page)).toContainText(SECOND_DRAFT_UUID)
  expect(draftCalls).toBeGreaterThan(draftsBeforeSwitch)

  // Confirm hits truncated 201 JSON -> UNKNOWN_OUTCOME (not INTERNAL_ERROR) -> same-key retry succeeds
  await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Chưa rõ kết quả xác nhận')
  await expect(dialog(page).getByRole('button', { name: 'Kiểm tra Đơn của tôi' })).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Đối soát bằng khóa cũ' }).click()
  await expect(dialog(page)).toContainText('Đơn đặt pin đã được tạo')
})

test('409 DRAFT_ALREADY_USED navigates to #orders via Xem Đơn của tôi', async ({ page }) => {
  await page.route('**/api/v1/reservation-drafts', async (route) => {
    await route.fulfill({ status: 201, json: { is_simulated: true, draft: sampleDraft() } })
  })
  await page.route('**/api/v1/reservations', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 409,
        json: {
          error: {
            code: 'DRAFT_ALREADY_USED',
            message: 'Bản nháp này đã được xác nhận tạo đơn trước đó.',
            details: [],
          },
        },
      })
      return
    }
    await route.fulfill({
      json: { is_simulated: true, query: { status: null }, total: 1, reservations: [sampleReservation()] },
    })
  })

  await page.goto('/')
  await card(page, 'ST-01').click()
  await dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ }).click()
  await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()

  await expect(dialog(page).getByRole('alert')).toContainText('Bản nháp này đã được sử dụng')
  await dialog(page).getByRole('button', { name: 'Xem Đơn của tôi' }).click()

  await expect(dialog(page)).toHaveCount(0)
  await expect(page).toHaveURL(/#orders$/)
  const ordersRegion = page.getByRole('region', { name: 'Đơn của tôi' })
  await expect(ordersRegion).toBeVisible()
  await expect(ordersRegion).toContainText(ORDER_UUID)
})
