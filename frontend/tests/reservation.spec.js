import { test, expect } from '@playwright/test'

const card = (page, id) => page.locator('#station-list').getByRole('button', { name: new RegExp(id) })
const dialog = (page) => page.getByRole('dialog')
const sdkUrl = 'https://sg-webapi.opnavi.com/maps?**'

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
  await page.route(sdkUrl, (route) => route.abort())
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

