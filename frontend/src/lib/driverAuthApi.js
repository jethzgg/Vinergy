/**
 * HTTP client for Google OAuth driver profile and simulated partner linking.
 * Reuses reservationsApi's jsonRequest & CSRF token management so all auth,
 * booking, and chat flows share the same HttpOnly `vinergy_sid` cookie.
 */

import { jsonRequest, setCsrfToken } from './reservationsApi.js'

const apiBase = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000/api/v1').replace(/\/+$/, '')

export function getGoogleLoginUrl() {
  return `${apiBase}/auth/google/login`
}

export async function getAuthConfig(options = {}) {
  return jsonRequest('/auth/config', { method: 'GET', signal: options.signal })
}

export async function getAuthMe(options = {}) {
  const res = await jsonRequest('/auth/me', { method: 'GET', signal: options.signal })
  if (res.ok && res.body?.csrf_token) {
    setCsrfToken(res.body.csrf_token)
  } else if (res.status === 401) {
    setCsrfToken(null)
  }
  return res
}

export async function logoutAuthSession(options = {}) {
  const res = await jsonRequest('/auth/session', { method: 'DELETE', signal: options.signal })
  if (res.ok || res.status === 401) {
    setCsrfToken(null)
  }
  return res
}

export async function startPartnerLink(partnerCode, options = {}) {
  return jsonRequest(`/driver/links/${encodeURIComponent(partnerCode)}/start`, {
    method: 'POST',
    signal: options.signal,
  })
}

export async function completePartnerLink(partnerCode, payload, options = {}) {
  return jsonRequest(`/driver/links/${encodeURIComponent(partnerCode)}/complete`, {
    method: 'POST',
    body: payload,
    signal: options.signal,
  })
}

export async function revokePartnerLink(linkId, options = {}) {
  return jsonRequest(`/driver/links/${encodeURIComponent(linkId)}`, {
    method: 'DELETE',
    signal: options.signal,
  })
}
