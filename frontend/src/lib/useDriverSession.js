import { useCallback, useEffect, useRef, useState } from 'react'
import { createDriverDemoSession, getAuthConfig, getAuthMe, logoutAuthSession } from './driverAuthApi.js'
import { setCsrfToken } from './reservationsApi.js'

const NO_SESSION = 'Phiên đăng nhập không còn hiệu lực. Vui lòng đăng nhập lại.'
const LOGOUT_FAILED = 'Chưa xác nhận đăng xuất. Vui lòng thử lại.'
const CALLBACK_MESSAGES = new Map([
  ['access_denied', 'Bạn đã hủy đăng nhập Google.'],
  ['OAUTH_STATE_INVALID', 'Phiên đăng nhập Google đã hết hạn. Vui lòng thử lại.'],
  ['GOOGLE_OAUTH_FAILED', 'Đăng nhập Google không thành công. Vui lòng thử lại.'],
  ['GOOGLE_OAUTH_NOT_CONFIGURED', 'Đăng nhập Google hiện không khả dụng.'],
])

export function useDriverSession(enabled, clearPrivateView) {
  const [profile, setProfile] = useState(null)
  const [links, setLinks] = useState([])
  const [config, setConfig] = useState(null)
  const [configFailed, setConfigFailed] = useState(false)
  const [busy, setBusy] = useState(enabled)
  const [error, setError] = useState('')
  const [logoutFailed, setLogoutFailed] = useState(false)
  const [oauthMessage, setOauthMessage] = useState('')
  const [version, setVersion] = useState(0)
  const versionRef = useRef(0)
  const owner = useRef(null)
  const acceptedCsrf = useRef(null)
  const operation = useRef(null)
  const mutation = useRef(false)
  const configRequest = useRef(null)

  const advance = useCallback(() => setVersion(++versionRef.current), [])

  const applySession = useCallback((body) => {
    const nextOwner = body?.user?.user_id ?? null
    const nextCsrf = body?.csrf_token ?? null
    if (nextOwner !== owner.current && owner.current !== null) clearPrivateView()
    if (nextOwner !== owner.current || nextCsrf !== acceptedCsrf.current) advance()
    owner.current = nextOwner
    acceptedCsrf.current = nextCsrf
    setCsrfToken(nextCsrf)
    setProfile(body?.user ?? null)
    setLinks(Array.isArray(body?.partner_links) ? body.partner_links : [])
  }, [advance, clearPrivateView])

  const loadConfig = useCallback(async () => {
    configRequest.current?.abort()
    const request = new AbortController()
    configRequest.current = request
    setConfig(null)
    setConfigFailed(false)
    try {
      const result = await getAuthConfig({ signal: request.signal })
      if (request.signal.aborted) return
      if (result.ok && result.body) setConfig(result.body)
      else setConfigFailed(true)
    } catch {
      if (!request.signal.aborted) setConfigFailed(true)
    }
  }, [])

  const begin = useCallback(() => {
    operation.current?.abort()
    const request = new AbortController()
    operation.current = request
    return request
  }, [])

  const sync = useCallback(async (demoUser, quiet = false) => {
    if (!enabled || !navigator.onLine || mutation.current || (quiet && operation.current)) return false
    const request = begin()
    const options = { signal: request.signal }
    if (demoUser) {
      mutation.current = true
      advance()
      clearPrivateView()
      setLogoutFailed(false)
    }
    if (!quiet) setBusy(true)
    setError('')
    try {
      if (demoUser) {
        const created = await createDriverDemoSession(demoUser, options)
        if (!created.ok) throw new Error(created.body.error.message)
      }
      const result = await getAuthMe(options)
      if (request.signal.aborted) return false
      if (result.status === 401) {
        applySession(null)
        return false
      }
      if (!result.ok || !result.body?.user?.user_id || !result.body?.csrf_token) {
        throw new Error(result.body?.error?.message || 'Không thể xác minh phiên đăng nhập.')
      }
      applySession(result.body)
      return true
    } catch (failure) {
      if (!request.signal.aborted) {
        if (!quiet) applySession(null)
        setError(failure.message)
      }
      return false
    } finally {
      if (operation.current === request) {
        operation.current = null
        if (demoUser) mutation.current = false
        if (!quiet) setBusy(false)
      }
    }
  }, [advance, applySession, begin, clearPrivateView, enabled])

  const selectDemo = useCallback(user => config?.demo_login_enabled ? sync(user) : Promise.resolve(false),
    [config?.demo_login_enabled, sync])
  const refresh = useCallback(() => sync(), [sync])
  const reloadLinks = useCallback(() => sync(undefined, true), [sync])

  const logout = useCallback(async () => {
    if (!enabled || !navigator.onLine || mutation.current) return
    const request = begin()
    const options = { signal: request.signal }
    const target = { user: owner.current, csrf: acceptedCsrf.current }
    mutation.current = true
    advance()
    setBusy(true)
    setError('')
    try {
      const result = await logoutAuthSession(options).catch(failure => {
        if (request.signal.aborted) throw failure
        return null
      })
      if (request.signal.aborted) return
      if (result?.status === 204 || result?.status === 401) {
        applySession(null)
        setLogoutFailed(false)
        return
      }
      if (!result || (result.status === 403 && result.body?.error?.code === 'CSRF_INVALID')) {
        const current = await getAuthMe(options)
        if (request.signal.aborted) return
        if (current.status === 401) {
          applySession(null)
          setLogoutFailed(false)
          return
        }
        const { user, csrf_token: csrf } = current.body ?? {}
        if (current.ok && user?.user_id && csrf && (user.user_id !== target.user || csrf !== target.csrf)) {
          applySession(current.body)
          setLogoutFailed(false)
          return
        }
      }
      setLogoutFailed(true)
    } catch {
      if (!request.signal.aborted) setLogoutFailed(true)
    } finally {
      if (operation.current === request) {
        operation.current = null
        mutation.current = false
        setBusy(false)
      }
    }
  }, [advance, applySession, begin, enabled])

  const onUnauthorized = useCallback(() => {
    if (version !== versionRef.current || mutation.current) return
    operation.current?.abort()
    operation.current = null
    applySession(null)
    setBusy(false)
    setError(NO_SESSION)
  }, [applySession, version])

  useEffect(() => {
    if (!enabled) return
    const url = new URL(window.location.href)
    const callbackError = url.searchParams.get('auth_error')
    if (callbackError) setOauthMessage(CALLBACK_MESSAGES.get(callbackError) ?? 'Đăng nhập Google không thành công. Vui lòng thử lại.')
    if (callbackError || url.searchParams.has('auth')) {
      url.searchParams.delete('auth_error')
      url.searchParams.delete('auth')
      window.history.replaceState(window.history.state, '', url)
    }
    loadConfig()
    return () => configRequest.current?.abort()
  }, [enabled, loadConfig])

  useEffect(() => {
    if (enabled && navigator.onLine) refresh()
    return () => {
      if (!mutation.current) operation.current?.abort()
    }
  }, [enabled, refresh])

  useEffect(() => () => operation.current?.abort(), [])

  return {
    profile, links, config, configFailed, loadConfig, busy, error, version, logout, onUnauthorized, refresh, reloadLinks,
    logoutError: logoutFailed ? LOGOUT_FAILED : '', oauthMessage, selectDemo,
  }
}
