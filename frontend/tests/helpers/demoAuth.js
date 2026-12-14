import { expect } from '@playwright/test'

export const sessionRoute = /\/api\/v1\/(?:demo-session|auth\/me)$/
const emails = {
  'USER-A': 'minh.nguyen@vinergy.vn',
  'USER-B': 'linh.tran@vinergy.vn',
}

export function accountButton(page) {
  return page.locator('#header-demo-user')
}

export function respondWithDemoSession(route, user, token) {
  const status = route.request().method() === 'POST' ? 201 : 200
  const session = new URL(route.request().url()).pathname.endsWith('/auth/me')
    ? { user: { user_id: user, auth_provider: 'demo' }, partner_links: [] }
    : { session: { demo_user: user } }
  return route.fulfill({ status, json: { ...session, csrf_token: token } })
}

export async function selectDemoUser(page, user) {
  const login = page.getByRole('dialog', { name: 'Đăng nhập Vinergy' })
  const account = accountButton(page)
  if (!await login.isVisible()) {
    await account.click()
    if (!await login.isVisible()) {
      await page.getByRole('button', { name: 'Chuyển tài khoản', exact: true }).click()
    }
  }
  await login.getByRole('button', { name: emails[user], exact: true }).click()
  await expect(account).toHaveText(emails[user])
}

export function mockDemoCapability(page) {
  return page.route('**/api/v1/auth/config', route => route.fulfill({ json: {
    demo_login_enabled: true, google_oauth_configured: false, partner_link_demo_enabled: false,
  } }))
}
