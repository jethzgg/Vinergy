/**
 * HTTP client for Google OAuth driver profile and simulated partner linking.
 * Reuses reservationsApi's jsonRequest & CSRF token management so all auth,
 * booking, and chat flows share the same HttpOnly `vinergy_sid` cookie.
 */

import { jsonRequest } from './reservationsApi.js'

const apiBase = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000/api/v1').replace(/\/+$/, '')

export function getGoogleLoginUrl() {
  return `${apiBase}/auth/google/login`
}

export async function getAuthConfig(options = {}) {
  return jsonRequest('/auth/config', { signal: options.signal, clearCsrfOn401: false })
}

export function getAuthMe({ signal } = {}) {
  return jsonRequest('/auth/me', { signal, clearCsrfOn401: false })
}

export function createDriverDemoSession(demoUser, { signal } = {}) {
  return jsonRequest('/demo-session', {
    method: 'POST', body: { demo_user: demoUser }, signal, clearCsrfOn401: false,
  })
}

export function logoutAuthSession({ signal } = {}) {
  return jsonRequest('/auth/session', { method: 'DELETE', signal, clearCsrfOn401: false })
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
