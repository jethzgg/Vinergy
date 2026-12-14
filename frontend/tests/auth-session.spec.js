import { expect, test } from '@playwright/test'

async function mockAuth(page, { demoEnabled = true, initialUser = null, partnerLinks = [] } = {}) {
  let user = initialUser
  const selections = []
  const logout = { status: 500, requests: [], responseLost: false }
  await page.route('**/api/v1/auth/config', route => route.fulfill({ json: {
    google_oauth_configured: true, demo_login_enabled: demoEnabled, partner_link_demo_enabled: true,
  } }))
  await page.route('**/api/v1/demo-session', async route => {
    if (route.request().method() === 'POST') {
      user = route.request().postDataJSON().demo_user
      selections.push(user)
    }
    return user
      ? route.fulfill({ json: { session: { demo_user: user }, csrf_token: 'fixture-csrf' } })
      : route.fulfill({ status: 401, json: {} })
  })
  await page.route('**/api/v1/auth/me', route => user
    ? route.fulfill({ json: { user: { user_id: user, auth_provider: user.startsWith('USER-') ? 'demo' : 'google',
      display_name: user, email: user === 'DRV-TEST' ? 'driver@example.test' : null }, csrf_token: 'fixture-csrf', partner_links: partnerLinks } })
    : route.fulfill({ status: 401, json: {} }))
  await page.route('**/api/v1/auth/session', async route => {
    logout.requests.push(await route.request().headerValue('x-csrf-token'))
    if (logout.status === 204 || logout.status === 401) user = null
    if (logout.responseLost) return route.abort()
    return route.fulfill(logout.status === 204 ? { status: 204 } : { status: logout.status, json: {} })
  })
  return { selections, logout }
}

test('demo sign-in requires an explicit sample account and leaves Google separate', async ({ page }) => {
  const { selections } = await mockAuth(page)
  await page.goto('/')
  const trigger = page.getByRole('button', { name: 'Đăng nhập', exact: true }).first()
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Đăng nhập Vinergy' })
  await expect(dialog.getByRole('link', { name: 'Đăng nhập Google' })).toBeVisible()
  await expect(dialog.getByLabel('Mật khẩu')).toHaveCount(0)
  expect(selections).toEqual([])
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await dialog.getByRole('button', { name: /linh\.tran/ }).click()
  await expect(page.getByRole('button', { name: 'linh.tran@vinergy.vn' })).toBeVisible()
  expect(selections).toEqual(['USER-B'])
})

test('disabled demo sign-in offers only Google from the order sign-in dialog', async ({ page }) => {
  const { selections } = await mockAuth(page, { demoEnabled: false })
  await page.goto('/#orders')
  await page.getByRole('main').getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Đăng nhập Vinergy' })
  await expect(dialog.getByRole('link', { name: 'Đăng nhập Google' })).toBeVisible()
  await expect(dialog.getByText('Tài khoản demo')).toHaveCount(0)
  expect(selections).toEqual([])
})

test('callback error survives session bootstrap and only its query flag is removed', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/?auth_error=access_denied&retained=1#orders')
  await expect(page.getByText('Bạn đã hủy đăng nhập Google.')).toBeVisible()
  await expect(page).toHaveURL(/\?retained=1#orders$/)
})

for (const status of [403, 500]) {
  test(`logout failure ${status} leaves the profile visible and retry confirms logout`, async ({ page }) => {
    const { logout } = await mockAuth(page, { initialUser: 'DRV-TEST' })
    logout.status = status
    await page.goto('/#orders')
    const account = page.getByRole('button', { name: 'driver@example.test' })
    await account.click()
    await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
    await expect(page.getByText('Chưa xác nhận đăng xuất.', { exact: false })).toBeVisible()
    await expect(account).toBeVisible()
    logout.status = 204
    await page.getByRole('button', { name: 'Thử đăng xuất lại' }).click()
    await expect(account).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('main').getByRole('button', { name: 'Đăng nhập', exact: true })).toBeEnabled()
    expect(logout.requests).toEqual(['fixture-csrf', 'fixture-csrf'])
  })
}


test('lost logout response is reconciled against the server session', async ({ page }) => {
  const { logout } = await mockAuth(page, { initialUser: 'DRV-TEST' })
  logout.status = 204
  logout.responseLost = true
  await page.goto('/#orders')
  const account = page.getByRole('button', { name: 'driver@example.test' })
  await account.click()
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
  await expect(account).toHaveCount(0)
  await expect(page.getByText('Chưa xác nhận đăng xuất.', { exact: false })).toHaveCount(0)
})

test('late Google profile is discarded after switching to a demo account', async ({ page }) => {
  const { logout } = await mockAuth(page, {
    initialUser: 'DRV-TEST',
    partnerLinks: [{ link_id: 'lnk_fixture', partner_name: 'Grab Driver', external_driver_id: 'fixture' }],
  })
  await page.route('**/api/v1/driver/links/lnk_fixture', route => route.fulfill({ status: 204 }))
  await page.goto('/#orders')
  await page.getByRole('button', { name: 'driver@example.test' }).click()
  await page.getByRole('button', { name: 'Đối tác mô phỏng (1)' }).click()

  let releaseProfile, notifyStarted
  const started = new Promise(resolve => { notifyStarted = resolve })
  const delayed = new Promise(resolve => { releaseProfile = resolve })
  await page.route('**/api/v1/auth/me', async route => {
    notifyStarted()
    await delayed
    await route.fulfill({ json: {
      user: { user_id: 'DRV-TEST', auth_provider: 'google', email: 'driver@example.test' },
      csrf_token: 'stale-fixture-csrf', partner_links: [],
    } }).catch(() => {})
  }, { times: 1 })

  try {
    const links = page.getByRole('dialog', { name: 'Liên kết tài khoản tài xế đối tác' })
    await links.getByRole('button', { name: 'Hủy', exact: true }).click()
    await started
    await links.getByRole('button', { name: 'Đóng hộp thoại liên kết đối tác' }).click()
    await page.getByRole('button', { name: 'driver@example.test' }).click()
    await page.getByRole('button', { name: 'Chuyển tài khoản' }).click()
    await page.getByRole('dialog', { name: 'Đăng nhập Vinergy' }).getByRole('button', { name: 'linh.tran@vinergy.vn' }).click()
    await expect(page.getByRole('button', { name: 'linh.tran@vinergy.vn' })).toBeVisible()
  } finally {
    releaseProfile()
  }

  logout.status = 204
  await page.getByRole('button', { name: 'linh.tran@vinergy.vn' }).click()
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
  await expect.poll(() => logout.requests).toEqual(['fixture-csrf'])
})

test('unconfirmed logout prevents reservation draft writes', async ({ page }) => {
  await mockAuth(page, { initialUser: 'DRV-TEST' })
  let drafts = 0
  await page.route('**/api/v1/reservation-drafts', async route => {
    drafts += 1
    await route.fulfill({ status: 503, json: {} })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'driver@example.test' }).click()
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
  await expect(page.getByText('Chưa xác nhận đăng xuất.', { exact: false })).toBeVisible()
  await page.locator('#station-list').getByRole('button', { name: /ST-01/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Đặt giữ 1 pin/ }).click()
  await expect(page.getByRole('dialog', { name: 'Xác nhận đặt 1 pin đổi' })).toBeVisible()
  await expect(page.waitForRequest('**/api/v1/reservation-drafts', { timeout: 500 })).rejects.toThrow()
  expect(drafts).toBe(0)
})
