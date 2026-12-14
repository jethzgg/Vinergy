import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

const backendDir = fileURLToPath(new URL('../../backend/', import.meta.url))

test('Google callback creates a browser session that can reserve and is revoked on logout', async ({ page }) => {
  test.skip(!process.env.TEST_DATABASE_URL, 'Requires an isolated test database')
  execFileSync('python', ['-c', `
import os
from pathlib import Path
import psycopg

url = os.environ["TEST_DATABASE_URL"]
if not psycopg.conninfo.conninfo_to_dict(url).get("dbname", "").endswith("_test"):
    raise SystemExit("Requires a database ending in _test")

root = Path.cwd().parent / "db"
with psycopg.connect(url, autocommit=True) as conn:
    if conn.execute("SELECT to_regclass('public.station')").fetchone()[0] is None:
        migrations = sorted((root / "migrations").glob("*.sql"))
    else:
        migrations = sorted((root / "migrations").glob("00[34]_*.sql"))
    for migration in migrations:
        conn.execute(migration.read_text(encoding="utf-8"))
    conn.execute((root / "reset.sql").read_text(encoding="utf-8"))
    conn.execute((root / "seed.sql").read_text(encoding="utf-8"))
`], { cwd: backendDir, stdio: 'pipe' })

  await page.route('https://accounts.google.com/**', route => route.abort())
  await page.goto('/')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.getByRole('dialog', { name: 'Đăng nhập Vinergy' }).getByRole('link', { name: 'Đăng nhập Google' }).click()
  const account = page.getByRole('button', { name: 'driver@example.test', exact: true })
  await expect(account).toBeVisible()
  await expect(page).not.toHaveURL(/auth=google_ok/)

  await page.locator('#station-list').getByRole('button', { name: /ST-01/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Đặt giữ 1 pin/ }).click()
  const form = page.getByRole('dialog', { name: 'Xác nhận đặt 1 pin đổi' })
  const confirmed = page.waitForResponse(response =>
    response.url().endsWith('/api/v1/reservations') && response.request().method() === 'POST' && response.status() === 201)
  await form.getByRole('button', { name: 'Xác nhận đặt 1 pin' }).click()
  const { reservation } = await (await confirmed).json()
  await expect(page.getByText('Đơn đặt pin đã được tạo', { exact: true })).toBeVisible()
  await page.goto('/#orders')
  await expect(page.getByRole('button', { name: new RegExp(reservation.reservation_id) })).toContainText('Đang giữ pin')
  await account.click()
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
  await expect(account).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('main').getByRole('button', { name: 'Đăng nhập', exact: true })).toBeVisible()
})
