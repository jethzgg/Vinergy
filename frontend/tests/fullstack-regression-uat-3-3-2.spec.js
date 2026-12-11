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
const chatDialog = (page) => page.getByRole('dialog', { name: 'Trợ lý Vinergy' })
const orderPanel = (page) => page.getByRole('region', { name: 'Chi tiết đơn đặt pin' })
const cancelOrderDialog = (page) => page.getByRole('dialog', { name: 'Hủy đơn đặt pin?' })

function pythonBin() {
  const candidates = [
    path.join(REPO_ROOT, 'backend', '.venv', 'Scripts', 'python.exe'),
    path.join(REPO_ROOT, '.venv', 'Scripts', 'python.exe'),
    path.join(REPO_ROOT, 'backend', '.venv', 'bin', 'python'),
    path.join(REPO_ROOT, '.venv', 'bin', 'python'),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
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

async function sendChatMessage(page, text) {
  const chat = chatDialog(page)
  const msg = chat.getByLabel('Tin nhắn')
  await msg.fill(text)
  await expect(chat.getByRole('button', { name: 'Gửi', exact: true })).toBeEnabled()
  await msg.press('Enter')
}

test.describe('WBS 3.3.2 Full-stack Regression & Internal UAT (Real FastAPI + Real PostgreSQL)', () => {
  test.skip(!TEST_DB_URL, 'TEST_DATABASE_URL is required for full-stack PostgreSQL UAT tests')

  test.beforeEach(async ({ page }) => {
    dbExec('reset')
    // Only abort the external basemap style; every /api/v1/* call hits the real backend.
    await page.route('https://tiles.openfreemap.org/styles/liberty', (route) => route.abort())
  })

  test('UAT-01: Form + Chat contention on the last battery at ST-01 never overbooks', async ({ page }) => {
    dbExec(
      'exec',
      "UPDATE station_battery_stock SET available_batteries = 1 WHERE station_id = 'ST-01' AND family_code = 'FAM_A'",
    )
    await page.goto('/')
    await selectDemoUser(page, 'USER-A')
    await page.getByRole('button', { name: 'Trợ lý chat' }).click()

    const chat = chatDialog(page)
    await sendChatMessage(page, 'Đặt giúp tôi 1 pin FAM_A tại trạm ST-01.')
    const confirmBtn = chat.getByRole('button', { name: 'Xác nhận đặt 1 pin' })
    await expect(confirmBtn).toBeEnabled()
    expect(getStock('ST-01', 'FAM_A')).toBe(1)

    // USER-B wins the last battery via Form REST API while USER-A reviews the Chat draft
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
          'Idempotency-Key': 'uat-332-form-wins-last-battery',
        },
        data: { draft_id: dObj.draft_id, station_id: 'ST-01', family_code: 'FAM_A', quantity: 1 },
      })
      expect(confirmB.status()).toBe(201)
    } finally {
      await apiCtx.dispose()
    }

    expect(getStock('ST-01', 'FAM_A')).toBe(0)

    // USER-A clicks Confirm in Chat -> rejected cleanly with OUT_OF_STOCK, zero overbooking
    await confirmBtn.click()
    await expect(chat.getByRole('alert')).toContainText(/hết pin/i)
    await expect(chat.getByRole('heading', { name: /Đã xác nhận đơn/ })).toHaveCount(0)
    expect(getStock('ST-01', 'FAM_A')).toBe(0)
    expect(dbExec('exec', 'SELECT count(*) FROM reservation')[0][0]).toBe(1)
  })

  test('UAT-02: CONV-01 / DLG-15 charge -> swap at ST-02 picks ST-03, confirms, reloads, cancels & syncs station list', async ({
    page,
  }) => {
    await page.goto('/')
    await selectDemoUser(page, 'USER-A')
    await page.getByRole('button', { name: 'Trợ lý chat' }).click()

    const chat = chatDialog(page)
    await chat.locator('summary').click()
    await chat.getByLabel('Vĩ độ').fill('20.9958')
    await chat.getByLabel('Kinh độ').fill('105.8675')

    // Turn 1: Charging search at ST-02 -> ST-02 at 0.0 km, no booking button
    await sendChatMessage(page, 'Tìm giúp tôi trạm sạc gần tôi nhất.')
    const chargingRow = chat.getByTestId('chat-station-row-ST-02')
    await expect(chargingRow).toContainText('0.0 km')
    await expect(chargingRow.getByRole('button', { name: /đặt|nháp/i })).toHaveCount(0)

    // Turn 2: Book nearest battery -> skips ST-02 (charging only) and ST-05 (0 stock), picks ST-03 (2.6 km)
    await sendChatMessage(page, 'Đặt giúp tôi 1 pin ở trạm gần nhất.')
    const confirmBtn = chat.getByRole('button', { name: 'Xác nhận đặt 1 pin' })
    await expect(confirmBtn).toBeEnabled()
    await expect(chat).toContainText('ST-03')
    expect(getStock('ST-03', 'FAM_A')).toBe(8)

    await confirmBtn.click()
    await expect(chat.getByRole('heading', { name: /Đã xác nhận đơn/ })).toBeVisible()
    expect(getStock('ST-03', 'FAM_A')).toBe(7)

    // Navigate to order detail, verify reload persistence, cancel, and verify station list stock returns to 8
    await chat.getByRole('link', { name: 'Xem đơn của tôi' }).click()
    await expect(orderPanel(page)).toContainText('ACTIVE')
    await page.reload()
    await expect(orderPanel(page)).toContainText('ACTIVE')

    await orderPanel(page).getByRole('button', { name: 'Hủy đơn này' }).click()
    await cancelOrderDialog(page).getByRole('button', { name: 'Xác nhận hủy đơn' }).click()
    await expect(orderPanel(page)).toContainText('CANCELLED')
    expect(getStock('ST-03', 'FAM_A')).toBe(8)

    await page.getByRole('link', { name: 'Tìm trạm' }).click()
    await expect(card(page, 'ST-03')).toContainText(/8\s*pin FAM_A/)
  })

  test('UAT-03: Cross-user switch clears private chat turns and isolates orders', async ({ page }) => {
    await page.goto('/')
    await selectDemoUser(page, 'USER-A')
    await page.getByRole('button', { name: 'Trợ lý chat' }).click()

    const chat = chatDialog(page)
    await sendChatMessage(page, 'Đặt giúp tôi 1 pin FAM_A tại trạm ST-01.')
    await chat.getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
    const heading = chat.getByRole('heading', { name: /Đã xác nhận đơn/ })
    await expect(heading).toBeVisible()
    const orderIdMatch = (await heading.innerText()).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)
    expect(orderIdMatch).not.toBeNull()
    const orderId = orderIdMatch[0]
    expect(getStock('ST-01', 'FAM_A')).toBe(5)

    // Close chat, switch to USER-B, reopen chat -> USER-A turns are discarded
    await page.keyboard.press('Escape')
    await selectDemoUser(page, 'USER-B')
    await page.getByRole('button', { name: 'Trợ lý chat' }).click()
    await expect(chatDialog(page)).not.toContainText(orderId)
    await expect(chatDialog(page)).not.toContainText('Đặt giúp tôi 1 pin FAM_A tại trạm ST-01.')

    // USER-B cannot see or access USER-A's order
    await page.keyboard.press('Escape')
    await page.goto(`/#orders/${orderId}`)
    await expect(orderPanel(page).getByRole('alert')).toContainText('Không tìm thấy đơn đặt pin trong phiên hiện tại')
    expect(getStock('ST-01', 'FAM_A')).toBe(5)
  })

  test('UAT-04: Missing-context clarification, 2-battery guard, charging-port guard, and 0.5 km range limit', async ({
    page,
  }) => {
    await page.goto('/')
    await selectDemoUser(page, 'USER-A')
    await page.getByRole('button', { name: 'Trợ lý chat' }).click()

    const chat = chatDialog(page)
    await chat.locator('summary').click()
    await chat.getByLabel('Vĩ độ').fill('')
    await chat.getByRole('combobox', { name: 'Nhóm pin', exact: true }).selectOption('')

    // Missing location & family -> clarification card -> fill LOC-01 + FAM_A -> resume search
    await sendChatMessage(page, 'Tìm trạm đổi pin trong bán kính 2 km.')
    const resumeBtn = chat.getByRole('button', { name: 'Tiếp tục yêu cầu' })
    await expect(resumeBtn).toBeDisabled()
    await chat.getByRole('button', { name: 'Chọn LOC-01' }).click()
    await chat.getByRole('combobox', { name: 'Nhóm pin', exact: true }).selectOption('FAM_A')
    await expect(resumeBtn).toBeEnabled()
    await resumeBtn.click()
    await expect(chat.getByTestId('chat-station-row-ST-01')).toBeVisible()

    // 2 batteries (DLG-09) & charging port (DLG-16) write zero drafts
    await sendChatMessage(page, 'Đặt giúp tôi 2 viên pin ở trạm ST-01.')
    await expect(chat.getByRole('button', { name: 'Đồng ý tạo bản nháp 1 pin' })).toBeVisible()
    await sendChatMessage(page, 'Đặt cho tôi 1 cổng sạc ở trạm ST-02.')
    await expect(chat).toContainText('Trạm sạc chỉ hỗ trợ tra cứu')

    // Range limit 0.5 km at ST-05 (DLG-18) returns NO_ELIGIBLE_STATION and never widens to ST-03
    const latInput = chat.getByLabel('Vĩ độ')
    if (!(await latInput.isVisible())) {
      await chat.locator('summary').click()
    }
    await latInput.fill('21.0032')
    await chat.getByLabel('Kinh độ').fill('105.856')
    await sendChatMessage(page, 'Đặt 1 pin ở trạm gần nhất trong bán kính 0.5 km.')
    await expect(chat).toContainText(/0\.5 km|không có trạm|không tìm thấy/i)
    await expect(chat.getByRole('button', { name: 'Xác nhận đặt 1 pin' })).toHaveCount(0)

    expect(dbExec('exec', 'SELECT count(*) FROM reservation_draft')[0][0]).toBe(0)
    expect(dbExec('exec', 'SELECT count(*) FROM reservation')[0][0]).toBe(0)
  })

  test('UAT-05: 320px mobile layout, Escape keyboard close, and simulated-data disclosures stay intact', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/')
    await selectDemoUser(page, 'USER-A')

    await expect(page.locator('#station-list')).toContainText('ST-01')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy()
    await expect(page.locator('body')).toContainText(/mô phỏng/i)

    await page.getByRole('button', { name: 'Trợ lý chat' }).click()
    const chat = chatDialog(page)
    await expect(chat).toBeVisible()
    await expect(chat).toContainText('Dữ liệu mô phỏng')
    expect(await chat.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()

    await page.keyboard.press('Escape')
    await expect(chat).toHaveCount(0)

    await page.getByRole('link', { name: 'Đơn của tôi' }).click()
    await expect(page.locator('body')).toContainText('Bạn chưa có đơn đặt pin.')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy()
  })
})
