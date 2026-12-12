import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, request as playwrightRequest } from '@playwright/test'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '../..')
const BACKEND_API = 'http://127.0.0.1:8014/api/v1'
const FRONTEND_ORIGIN = 'http://127.0.0.1:5184'

const TEST_DB_URL = (process.env.TEST_DATABASE_URL || '').trim()

const card = (page, id) => page.locator('#station-list').getByRole('button', { name: new RegExp(id) })
const dialog = (page) => page.getByRole('dialog')
const orderPanel = (page) => page.getByRole('region', { name: 'Chi tiết đơn đặt pin' })
const cancelOrderDialog = (page) => page.getByRole('dialog', { name: 'Hủy đơn đặt pin?' })

function pythonBin() {
  const winVenv = path.join(REPO_ROOT, 'backend', '.venv', 'Scripts', 'python.exe')
  if (fs.existsSync(winVenv)) return winVenv
  const unixVenv = path.join(REPO_ROOT, 'backend', '.venv', 'bin', 'python')
  if (fs.existsSync(unixVenv)) return unixVenv
  return 'python'
}

function dbExec(action, sql = '') {
  const script = `
import json, os, pathlib, sys
import psycopg

url = os.environ["TEST_DATABASE_URL"]
dbname = psycopg.conninfo.conninfo_to_dict(url).get("dbname", "")
if not dbname.endswith("_test"):
    raise SystemExit(f"Refusing destructive DB action on {dbname!r}: must end in '_test'")

root = pathlib.Path(sys.argv[1])
action = sys.argv[2]
stmt = sys.argv[3]

with psycopg.connect(url, autocommit=True) as conn:
    if action == "reset":
        if conn.execute("SELECT to_regclass('public.station')").fetchone()[0] is None:
            for mig in sorted((root / "db" / "migrations").glob("*.sql")):
                conn.execute(mig.read_text(encoding="utf-8"))
        elif conn.execute("SELECT 1 FROM pg_constraint WHERE conname = 'fk_draft_battery_stock'").fetchone() is not None:
            conn.execute((root / "db" / "migrations" / "002_reservation_stock.sql").read_text(encoding="utf-8"))
        conn.execute((root / "db" / "reset.sql").read_text(encoding="utf-8"))
        conn.execute((root / "db" / "seed.sql").read_text(encoding="utf-8"))
    elif action == "exec":
        cur = conn.execute(stmt)
        if cur.description:
            print(json.dumps(cur.fetchall(), default=str))
`
  const out = execFileSync(pythonBin(), ['-c', script, REPO_ROOT, action, sql], {
    env: { ...process.env, TEST_DATABASE_URL: TEST_DB_URL },
    encoding: 'utf-8',
  })
  return out.trim() ? JSON.parse(out.trim()) : null
}

function getStock(stationId = 'ST-01', familyCode = 'FAM_A') {
  const rows = dbExec(
    'exec',
    `SELECT available_batteries FROM station_battery_stock WHERE station_id = '${stationId}' AND family_code = '${familyCode}'`,
  )
  return rows[0][0]
}

async function selectDemoUser(page, user) {
  const select = page.getByLabel('Phiên demo:')
  await expect(select).toBeEnabled()
  const sessionPosted = page.waitForResponse(
    (res) => res.url().includes('/api/v1/demo-session') && res.request().method() === 'POST' && res.status() === 201,
  )
  await select.selectOption(user)
  await sessionPosted
  await expect(select).toBeEnabled()
  await expect(select).toHaveValue(user)
}

async function loseFirstConfirmationResponse(page, replayGate) {
  const attempts = []
  let originalOrder
  await page.route('**/api/v1/reservations', async route => {
    const request = route.request()
    if (request.method() !== 'POST') return route.continue()
    attempts.push({ key: request.headers()['idempotency-key'], body: request.postDataJSON() })
    if (attempts.length > 1) {
      await replayGate
      return route.continue()
    }

    const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 })
    expect(response.status()).toBe(201)
    originalOrder = (await response.json()).reservation
    await route.abort('failed')
  })
  return { attempts, getOriginalOrder: () => originalOrder }
}

test.describe('Full-stack reservation journeys (Real FastAPI + Real PostgreSQL)', () => {
  test.skip(!TEST_DB_URL, 'TEST_DATABASE_URL is required for full-stack PostgreSQL E2E tests')

  test.beforeEach(async ({ page }) => {
    dbExec('reset')
    // Only abort the external basemap style; every /api/v1/* call hits the real backend.
    await page.route('https://tiles.openfreemap.org/styles/liberty', (route) => route.abort())
  })

  test('chat uses the live station data and confirms a draft through the reservation API', async ({ page }) => {
    await page.goto('/')
    await selectDemoUser(page, 'USER-A')
    await page.getByRole('button', { name: 'Trợ lý chat' }).click()

    const chat = page.getByRole('dialog', { name: 'Trợ lý Vinergy' })
    const message = chat.getByLabel('Tin nhắn')
    const startingStock = getStock('ST-01', 'FAM_A')
    await message.fill('Tìm trạm đổi pin trong 2 km')
    await message.press('Enter')
    await expect(chat.getByTestId('chat-station-row-ST-01')).toContainText(`${startingStock} pin khả dụng`)

    await message.fill('Đặt giúp tôi 1 pin FAM_A tại trạm ST-01.')
    await message.press('Enter')
    const confirm = chat.getByRole('button', { name: 'Xác nhận đặt 1 pin' })
    await expect(confirm).toBeEnabled()
    expect(getStock('ST-01', 'FAM_A')).toBe(startingStock)

    await confirm.click()
    await expect(chat.getByRole('heading', { name: /Đã xác nhận đơn/ })).toBeVisible()
    expect(getStock('ST-01', 'FAM_A')).toBe(startingStock - 1)
    await chat.getByRole('link', { name: 'Xem đơn của tôi' }).click()
    await expect(orderPanel(page)).toContainText('ACTIVE')
  })

  test('Full-stack E2E: search -> draft (no stock hold) -> confirm -> reload -> ownership isolation -> cancel -> stock restored', async ({
    page,
  }) => {
    await page.goto('/')
    await selectDemoUser(page, 'USER-A')

    await expect(card(page, 'ST-01')).toContainText(/6\s*pin FAM_A/)
    await card(page, 'ST-01').click()
    await dialog(page).getByRole('button', { name: 'Đặt giữ 1 pin (FAM_A)' }).click()

    await expect(dialog(page)).toContainText('Bản nháp chưa giữ tồn kho')
    await expect(dialog(page)).toContainText('ST-01')
    await expect(dialog(page)).toContainText('FAM_A')
    await expect(dialog(page)).toContainText('1 pin')
    await expect(dialog(page)).toContainText('15 phút')
    expect(getStock('ST-01', 'FAM_A')).toBe(6)

    await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
    await expect(dialog(page)).toContainText('Đơn đặt pin đã được tạo')
    await expect(dialog(page)).toContainText('ACTIVE')

    const resultText = await dialog(page).innerText()
    const uuidMatch = resultText.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)
    expect(uuidMatch).not.toBeNull()
    const orderId = uuidMatch[0]
    expect(getStock('ST-01', 'FAM_A')).toBe(5)

    // View created order and verify persistence across full browser reload
    await dialog(page).getByRole('button', { name: 'Xem đơn của tôi' }).click()
    await expect(orderPanel(page)).toContainText(orderId)
    await expect(orderPanel(page)).toContainText('ACTIVE')

    await page.reload()
    await expect(orderPanel(page)).toContainText(orderId)
    await expect(orderPanel(page)).toContainText('ACTIVE')

    // Return to station list: ST-01 reflects live DB stock = 5
    await page.getByRole('link', { name: 'Tìm trạm' }).click()
    await expect(card(page, 'ST-01')).toContainText(/5\s*pin FAM_A/)

    // Switch to USER-B: cannot list or access USER-A's order, stock untouched
    await selectDemoUser(page, 'USER-B')
    await page.getByRole('link', { name: 'Đơn của tôi' }).click()
    await expect(page.getByText('Bạn chưa có đơn đặt pin.')).toBeVisible()

    await page.goto(`/#orders/${orderId}`)
    await expect(orderPanel(page).getByRole('alert')).toContainText('Không tìm thấy đơn đặt pin trong phiên hiện tại')
    await expect(orderPanel(page).getByRole('button', { name: 'Hủy đơn này' })).toHaveCount(0)
    expect(getStock('ST-01', 'FAM_A')).toBe(5)

    // Switch back to USER-A, cancel order, reload, and verify stock restored once to 6
    await selectDemoUser(page, 'USER-A')
    await page.goto(`/#orders/${orderId}`)
    await expect(orderPanel(page)).toContainText('ACTIVE')
    await orderPanel(page).getByRole('button', { name: 'Hủy đơn này' }).click()
    await expect(cancelOrderDialog(page)).toContainText(orderId)
    await cancelOrderDialog(page).getByRole('button', { name: 'Xác nhận hủy đơn' }).click()

    await expect(orderPanel(page)).toContainText('CANCELLED')
    expect(getStock('ST-01', 'FAM_A')).toBe(6)

    await page.reload()
    await expect(orderPanel(page)).toContainText('CANCELLED')
    await expect(orderPanel(page).getByRole('button', { name: 'Hủy đơn này' })).toHaveCount(0)

    await page.getByRole('link', { name: 'Tìm trạm' }).click()
    await expect(card(page, 'ST-01')).toContainText(/6\s*pin FAM_A/)
  })

  test('AE-21 reopens a pending form confirmation and replays it without booking a second battery', async ({ page }) => {
    const { attempts, getOriginalOrder } = await loseFirstConfirmationResponse(page)
    let draftRequests = 0
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/reservation-drafts')) draftRequests += 1
    })
    const openForm = async (station = 'ST-01') => {
      await card(page, station).click()
      await dialog(page).getByRole('button', { name: 'Đặt giữ 1 pin (FAM_A)' }).click()
    }
    const closeForm = () => dialog(page).getByRole('button', { name: 'Đóng biểu mẫu đặt pin' }).click()
    const reconcile = dialog(page).getByRole('button', { name: 'Đối soát bằng khóa cũ' })

    await page.goto('/')
    await selectDemoUser(page, 'USER-A')
    expect(getStock()).toBe(6)
    await openForm()
    await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
    await expect(reconcile).toBeVisible()
    expect(getStock()).toBe(5)
    await closeForm()

    const draftsBeforeReopen = draftRequests
    await openForm()
    await expect(reconcile).toBeEnabled()
    await expect(dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' })).toHaveCount(0)
    expect(draftRequests).toBe(draftsBeforeReopen)
    expect(attempts).toHaveLength(1)
    await closeForm()

    await selectDemoUser(page, 'USER-B')
    await expect(page.getByRole('button', { name: 'Tiếp tục đối soát đặt pin' })).toHaveCount(0)
    await openForm()
    await expect(dialog(page)).toContainText('Bản nháp chưa giữ tồn kho')
    await expect(reconcile).toHaveCount(0)
    await closeForm()

    await selectDemoUser(page, 'USER-A')
    await page.reload()
    await openForm('ST-03')
    await expect(reconcile).toBeEnabled()
    expect(attempts).toHaveLength(1)
    const replayed = page.waitForResponse(response =>
      response.url().endsWith('/reservations') && response.request().method() === 'POST',
    )
    await reconcile.click()
    const response = await replayed
    expect(response.status()).toBe(200)
    expect(response.headers()['idempotent-replayed']).toBe('true')
    expect(attempts).toHaveLength(2)
    expect(Boolean(attempts[0].key) && attempts[1].key === attempts[0].key).toBe(true)
    expect(attempts[1].body).toEqual(attempts[0].body)
    const originalOrder = getOriginalOrder()
    await expect(dialog(page)).toContainText(originalOrder.reservation_id)
    expect(dbExec('exec', 'SELECT reservation_id FROM reservation')).toEqual([[originalOrder.reservation_id]])
    expect(getStock()).toBe(5)

    await dialog(page).getByRole('button', { name: 'Đóng kết quả đơn đặt pin' }).click()
    await openForm()
    await expect(dialog(page)).toContainText('Bản nháp chưa giữ tồn kho')
    await expect(reconcile).toHaveCount(0)
    expect(attempts).toHaveLength(2)
  })

  test('AE-21 can reopen reconciliation after the original station has run out of batteries', async ({ page }) => {
    dbExec(
      'exec',
      "UPDATE station_battery_stock SET available_batteries = 1 WHERE station_id = 'ST-01' AND family_code = 'FAM_A'",
    )
    let releaseReplay
    const replayGate = new Promise(resolve => { releaseReplay = resolve })
    const { attempts, getOriginalOrder } = await loseFirstConfirmationResponse(page, replayGate)

    await page.goto('/')
    await selectDemoUser(page, 'USER-A')
    await card(page, 'ST-01').click()
    await dialog(page).getByRole('button', { name: 'Đặt giữ 1 pin (FAM_A)' }).click()
    await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
    const reconcile = dialog(page).getByRole('button', { name: 'Đối soát bằng khóa cũ' })
    await expect(reconcile).toBeEnabled()
    expect(getStock()).toBe(0)
    await dialog(page).getByRole('button', { name: 'Kiểm tra Đơn của tôi' }).click()
    await page.getByRole('link', { name: 'Tìm trạm' }).click()
    await card(page, 'ST-01').click()
    await expect(dialog(page).getByRole('button', { name: /Đặt giữ 1 pin/ })).toBeDisabled()
    await page.keyboard.press('Escape')

    const resume = page.getByRole('button', { name: 'Tiếp tục đối soát đặt pin' })
    await resume.click({ timeout: 5000 })
    await expect(reconcile).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(resume).toBeFocused()
    await resume.press('Enter')
    await expect(reconcile).toBeEnabled()
    expect(attempts).toHaveLength(1)
    try {
      await reconcile.click()
      await expect(dialog(page).getByRole('status')).toContainText('Đang xác nhận')
      await page.keyboard.press('Tab')
      await expect(dialog(page)).toBeFocused()
    } finally {
      releaseReplay()
    }
    const orderId = getOriginalOrder().reservation_id
    await expect(dialog(page)).toContainText(orderId)
    expect(dbExec('exec', 'SELECT reservation_id FROM reservation')).toEqual([[orderId]])
    expect(getStock()).toBe(0)
  })

  test('Full-stack E2E: last-battery contention rejects UI confirm and offers nearest eligible ST-03', async ({
    page,
  }) => {
    dbExec(
      'exec',
      "UPDATE station_battery_stock SET available_batteries = 1 WHERE station_id = 'ST-01' AND family_code = 'FAM_A'",
    )

    await page.goto('/')
    await selectDemoUser(page, 'USER-A')
    await expect(card(page, 'ST-01')).toContainText(/1\s*pin FAM_A/)

    await card(page, 'ST-01').click()
    await dialog(page).getByRole('button', { name: 'Đặt giữ 1 pin (FAM_A)' }).click()
    await expect(dialog(page)).toContainText('Bản nháp chưa giữ tồn kho')

    // Isolated API context acts as USER-B and takes the last battery while USER-A is reviewing the draft
    const apiCtx = await playwrightRequest.newContext({ extraHTTPHeaders: { Origin: FRONTEND_ORIGIN } })
    try {
      const loginB = await apiCtx.post(`${BACKEND_API}/demo-session`, { data: { demo_user: 'USER-B' } })
      expect(loginB.status()).toBe(201)
      const csrfB = (await loginB.json()).csrf_token

      const draftB = await apiCtx.post(`${BACKEND_API}/reservation-drafts`, {
        headers: { 'X-CSRF-Token': csrfB },
        data: { family_code: 'FAM_A', quantity: 1, station_id: 'ST-01' },
      })
      expect(draftB.status()).toBe(201)
      const dObj = (await draftB.json()).draft

      const confirmB = await apiCtx.post(`${BACKEND_API}/reservations`, {
        headers: {
          'X-CSRF-Token': csrfB,
          'Idempotency-Key': 'qa-232-e2e-user-b-last-battery',
        },
        data: { draft_id: dObj.draft_id, station_id: 'ST-01', family_code: 'FAM_A', quantity: 1 },
      })
      expect(confirmB.status()).toBe(201)
    } finally {
      await apiCtx.dispose()
    }

    expect(getStock('ST-01', 'FAM_A')).toBe(0)

    // USER-A tries to confirm: real backend rejects with OUT_OF_STOCK and offers nearest ST-03
    await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
    await expect(dialog(page).getByRole('alert')).toContainText('hết pin khả dụng')
    await expect(dialog(page)).not.toContainText('Đơn đặt pin đã được tạo')

    expect(dbExec('exec', 'SELECT count(*) FROM reservation')[0][0]).toBe(1)
    expect(getStock('ST-01', 'FAM_A')).toBe(0)

    await dialog(page).getByRole('button', { name: 'Tìm trạm gần nhất còn pin' }).click()
    await expect(dialog(page)).toContainText('ST-03')
    await expect(dialog(page)).toContainText('0.9 km')
  })

  test('Full-stack E2E: expired hold reconciles to EXPIRED on reload and restores stock once', async ({ page }) => {
    await page.goto('/')
    await selectDemoUser(page, 'USER-A')

    await card(page, 'ST-01').click()
    await dialog(page).getByRole('button', { name: 'Đặt giữ 1 pin (FAM_A)' }).click()
    await dialog(page).getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
    await expect(dialog(page)).toContainText('Đơn đặt pin đã được tạo')
    await dialog(page).getByRole('button', { name: 'Xem đơn của tôi' }).click()
    await expect(orderPanel(page)).toContainText('ACTIVE')
    expect(getStock('ST-01', 'FAM_A')).toBe(5)

    // Move reservation.expires_at into the past while still ACTIVE (must remain >= created_at)
    dbExec(
      'exec',
      "UPDATE reservation SET created_at = NOW() - INTERVAL '20 minutes', expires_at = NOW() - INTERVAL '1 minute' WHERE status = 'ACTIVE'",
    )

    await page.reload()
    await expect(orderPanel(page)).toContainText('EXPIRED')
    await expect(orderPanel(page).getByRole('button', { name: 'Hủy đơn này' })).toHaveCount(0)
    expect(getStock('ST-01', 'FAM_A')).toBe(6)

    const dbStatus = dbExec('exec', 'SELECT status, expired_at IS NOT NULL FROM reservation')[0]
    expect(dbStatus).toEqual(['EXPIRED', true])
  })

  test('Full-stack E2E: charge-only (ST-02), incompatible (ST-04), and out-of-stock (ST-05) cannot be reserved', async ({
    page,
  }) => {
    await page.goto('/')
    await selectDemoUser(page, 'USER-A')

    // ST-05 (OPEN, FAM_A stock = 0) shows disabled booking button
    await expect(card(page, 'ST-05')).toContainText(/0\s*pin FAM_A/)
    await card(page, 'ST-05').click()
    await expect(dialog(page).getByRole('button', { name: /không khả dụng/ })).toBeDisabled()
    await dialog(page).getByRole('button', { name: 'Đóng chi tiết trạm' }).click()

    // Clear radius so CHARGING search includes ST-02 (2.7 km) and verify no battery booking button
    await page.locator('#radius').fill('')
    await page.locator('label', { hasText: 'Sạc' }).click()
    await expect(card(page, 'ST-02')).toBeVisible()
    await card(page, 'ST-02').click()
    await expect(dialog(page)).toContainText('Không hỗ trợ đặt trước cổng sạc')
    await expect(dialog(page).getByRole('button', { name: /không khả dụng/ })).toBeDisabled()

    // Direct draft API checks against real backend reject ST-02 (CHARGING_ONLY), ST-04 (UNSUPPORTED_FAMILY), ST-05 (OUT_OF_STOCK)
    const apiCtx = await playwrightRequest.newContext({ extraHTTPHeaders: { Origin: FRONTEND_ORIGIN } })
    try {
      const login = await apiCtx.post(`${BACKEND_API}/demo-session`, { data: { demo_user: 'USER-A' } })
      const csrf = (await login.json()).csrf_token
      for (const [stationId, expectedReason] of [
        ['ST-02', 'CHARGING_ONLY'],
        ['ST-04', 'UNSUPPORTED_FAMILY'],
        ['ST-05', 'OUT_OF_STOCK'],
      ]) {
        const res = await apiCtx.post(`${BACKEND_API}/reservation-drafts`, {
          headers: { 'X-CSRF-Token': csrf },
          data: { family_code: 'FAM_A', quantity: 1, station_id: stationId },
        })
        expect(res.status()).toBe(409)
        const err = (await res.json()).error
        expect(err.code).toBe('STATION_NOT_ELIGIBLE')
        expect(err.details[0].reason).toBe(expectedReason)
      }
    } finally {
      await apiCtx.dispose()
    }
  })
})
