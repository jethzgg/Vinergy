import { expect, test } from '@playwright/test'

test('CONV-01: charging discovery card has no booking button and nearest swap draft holds 0 stock until confirmed', async ({
  page,
}) => {
  await page.goto('/')

  // Charging card shows ST-02 discovery-only without any draft CTA
  const chargingCard = page.getByTestId('station-search-chat-card').first()
  await expect(chargingCard).toContainText('KẾT QUẢ TRẠM SẠC (CHỈ TRA CỨU)')
  await expect(chargingCard).toContainText('ST-02')
  await expect(chargingCard.getByRole('button', { name: /Tạo bản nháp/ })).toHaveCount(0)

  // Nearest eligible swap draft card shows ST-03, FAM_A, 1 pin, 15 phút and non-stock-holding notice
  const draftCard = page.getByTestId('draft-confirm-chat-card-ST-03')
  await expect(draftCard).toBeVisible()
  await expect(draftCard).toContainText('ST-03')
  await expect(draftCard).toContainText('FAM_A')
  await expect(draftCard).toContainText('1 pin')
  await expect(draftCard).toContainText('15 phút')
  await expect(draftCard).toContainText('Bản nháp chưa giữ tồn kho')

  // Stock at ST-03 remains 8 before confirmation (AE-09)
  await expect(page.getByTestId('live-stock-ST-03')).toContainText('FAM_A: 8')

  // Confirm 1 battery -> stock drops 8 -> 7 and real order UUID link appears (AE-10)
  await draftCard.getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
  await expect(page.getByText('ĐÃ XÁC NHẬN GIỮ 1 PIN (ĐƠN THẬT TỪ MÁY CHỦ)')).toBeVisible()
  await expect(page.getByTestId('live-stock-ST-03')).toContainText('FAM_A: 7')
  await expect(page.getByRole('link', { name: /Xem chi tiết \/ Hủy đơn/ })).toBeVisible()
})

test('CONV-02 & CONV-03: clarification cards collect missing context and never guess family from vehicle brands', async ({
  page,
}) => {
  await page.goto('/')

  // CONV-03: VinFast Feliz never infers FAM_A or FAM_B
  await page.getByRole('button', { name: '3. Nêu hãng xe VinFast' }).click()
  const brandCard = page.getByTestId('clarification-card-BRAND_CANNOT_INFER_FAMILY')
  await expect(brandCard).toBeVisible()
  await expect(brandCard).toContainText('FAM_A')
  await expect(brandCard).toContainText('FAM_B')

  // CONV-02: Missing both location and family -> pick via chips and resume
  await page.getByRole('button', { name: '2. Thiếu vị trí & nhóm pin' }).click()
  const missingCard = page.getByTestId('clarification-card-MISSING_CONTEXT')
  await expect(missingCard).toBeVisible()
  await missingCard.getByRole('button', { name: /Chọn LOC-01/ }).click()
  await missingCard.getByRole('button', { name: 'Chọn FAM_A' }).click()
  await missingCard.getByRole('button', { name: /Tiếp tục yêu cầu/ }).click()

  await expect(page.getByTestId('station-search-chat-card')).toContainText('ST-01')
})

test('CONV-08: changing choice from ST-01 to ST-03 locks the old draft card and requires renewed confirmation', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '8. Đổi ý ST-01 → ST-03' }).click()

  const oldDraft = page.getByTestId('draft-confirm-chat-card-ST-01')
  const newDraft = page.getByTestId('draft-confirm-chat-card-ST-03')

  await expect(oldDraft).toHaveAttribute('data-superseded', 'true')
  await expect(oldDraft).toContainText('Đã thay thế')
  await expect(oldDraft.getByRole('button', { name: 'Xác nhận đặt 1 pin' })).toHaveCount(0)

  await expect(newDraft).toHaveAttribute('data-superseded', 'false')
  await expect(page.getByTestId('live-stock-ST-01')).toContainText('FAM_A: 6')
  await expect(page.getByTestId('live-stock-ST-03')).toContainText('FAM_A: 8')

  await newDraft.getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
  await expect(page.getByTestId('live-stock-ST-01')).toContainText('FAM_A: 6')
  await expect(page.getByTestId('live-stock-ST-03')).toContainText('FAM_A: 7')
})

test('CONV-10: lost confirmation reconciles via same Idempotency-Key and 504 timeout opens MANUAL_FORM fallback', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '10. Lỗi LLM & Đối soát khóa' }).click()

  // Verify 504 UPSTREAM_TIMEOUT renders MANUAL_FORM fallback card
  const fallbackCard = page.getByTestId('manual-form-fallback-card')
  await expect(fallbackCard).toBeVisible()
  await expect(fallbackCard).toContainText('UPSTREAM_TIMEOUT')

  // Verify lost confirmation response -> UNKNOWN_OUTCOME -> same-key replay creates 1 order and holds 1 battery
  const st01Draft = page.getByTestId('draft-confirm-chat-card-ST-01')
  await st01Draft.getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
  await expect(page.getByTestId('confirm-unknown-outcome-alert')).toBeVisible()

  await page.getByRole('button', { name: 'Đối soát bằng khóa cũ' }).click()
  await expect(page.getByTestId('idempotent-replay-banner')).toBeVisible()
  await expect(page.getByTestId('live-stock-ST-01')).toContainText('FAM_A: 5')

  const ordersPanel = page.getByTestId('session-orders-panel')
  await expect(ordersPanel.getByRole('listitem')).toHaveCount(1)

  // Switch to manual fallback form and confirm it preserves selected context
  await fallbackCard.getByRole('button', { name: 'Chuyển sang biểu mẫu thủ công' }).click()
  await expect(page.getByTestId('manual-fallback-panel')).toBeVisible()
})

test('AE-23: mobile 320px viewport keeps BR-01 notice visible without horizontal overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/')

  await expect(page.getByText(/Dữ liệu mô phỏng \(BR-01\)/).first()).toBeVisible()
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  )
  expect(hasOverflow).toBe(false)
})

test('UNKNOWN_OUTCOME keeps same-key reconciliation clickable even after a newer draft supersedes the card', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '10. Lỗi LLM & Đối soát khóa' }).click()

  // Trigger lost confirmation response on ST-01 -> enters UNKNOWN_OUTCOME
  const st01Draft = page.getByTestId('draft-confirm-chat-card-ST-01')
  await st01Draft.getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
  await expect(st01Draft.getByTestId('confirm-unknown-outcome-alert')).toBeVisible()

  // User creates a new draft for ST-03 in chat -> ST-01 card becomes superseded
  await page.getByLabel('Nhập câu hỏi tiếng Việt cho trợ lý Vinergy').fill('Đặt giữ 1 pin ở trạm ST-03.')
  await page.getByRole('button', { name: 'Gửi tin nhắn' }).click()
  await expect(page.getByTestId('draft-confirm-chat-card-ST-03')).toBeVisible()

  // ST-01 card is marked superseded, yet same-key reconciliation remains visible and clickable
  await expect(st01Draft).toHaveAttribute('data-superseded', 'true')
  await expect(st01Draft.getByTestId('superseded-unknown-notice')).toBeVisible()
  const reconcileBtn = st01Draft.getByRole('button', { name: 'Đối soát bằng khóa cũ' })
  await expect(reconcileBtn).toBeVisible()
  await expect(reconcileBtn).toBeEnabled()

  // Clicking reconcile resolves the original ST-01 order with Idempotent-Replayed: true
  await reconcileBtn.click()
  await expect(page.getByTestId('idempotent-replay-banner')).toBeVisible()
  await expect(page.getByTestId('live-stock-ST-01')).toContainText('FAM_A: 5')
})
