import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, LogIn, LogOut, Mail, User, X } from 'lucide-react'
import { ACCOUNTS, getAccount, getUserEmail } from '../lib/searchOptions.js'
import { useDialogFocusTrap } from '../lib/useDialogFocusTrap.js'

function LoginModal({ busy, onClose, onLogin }) {
  const [email, setEmail] = useState(ACCOUNTS[0].email)
  const [password, setPassword] = useState('••••••••')
  const [error, setError] = useState('')
  const panelRef = useRef(null)
  const emailRef = useRef(null)
  const titleId = useId()

  useDialogFocusTrap(panelRef, emailRef, onClose, !busy)

  async function handleSubmit(event) {
    event.preventDefault()
    const normalized = email.trim().toLowerCase()
    if (!normalized || !normalized.includes('@')) {
      setError('Vui lòng nhập địa chỉ email hợp lệ.')
      return
    }
    const matched = ACCOUNTS.find((acc) => acc.email.toLowerCase() === normalized)
    const targetId = matched ? matched.id : ACCOUNTS[0].id
    const ok = await onLogin(targetId)
    if (ok) {
      onClose()
    } else {
      setError('Không thể đăng nhập lúc này. Vui lòng thử lại.')
    }
  }

  return (
    <div
      className="vg-backdrop fixed inset-0 z-[1300] flex items-center justify-center bg-slate-900/50 p-3"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="vg-rise w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-base font-semibold text-slate-900">
              Đăng nhập Vinergy
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Đăng nhập để đặt giữ pin và quản lý đơn hàng của bạn.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Đóng hộp thoại đăng nhập"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-3">
          <div>
            <label htmlFor="login-email" className="mb-1 block text-xs font-medium text-slate-700">
              Email
            </label>
            <input
              ref={emailRef}
              id="login-email"
              type="email"
              value={email}
              disabled={busy}
              onChange={(e) => {
                setEmail(e.target.value)
                setError('')
              }}
              placeholder="ban@vinergy.vn"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-swap-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="mb-1 block text-xs font-medium text-slate-700">
              Mật khẩu
            </label>
            <input
              id="login-password"
              type="password"
              value={password}
              disabled={busy}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Nhập mật khẩu"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-swap-600 focus:outline-none"
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <p className="mb-1.5 text-[11px] font-medium text-slate-500">Chọn nhanh tài khoản</p>
            <div className="space-y-1.5">
              {ACCOUNTS.map((acc) => {
                const selected = email.trim().toLowerCase() === acc.email.toLowerCase()
                return (
                  <button
                    key={acc.id}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEmail(acc.email)
                      setPassword('••••••••')
                      setError('')
                    }}
                    className={`flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${
                      selected
                        ? 'border-swap-600 bg-swap-50 text-swap-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="font-medium">{acc.email}</span>
                    <span className="text-[11px] text-slate-500">{acc.name}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs font-medium text-stop-600">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-swap-600 px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-swap-700 disabled:opacity-60"
          >
            <LogIn aria-hidden="true" className="size-4" />
            {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
          </button>
        </form>
      </div>
    </div>
  )
}

export default function DemoSessionBar({
  sessionUser,
  busy,
  onSelectUser,
  onLogout,
  loginOpen: controlledLoginOpen,
  onOpenLogin,
  onCloseLogin,
}) {
  const [internalLoginOpen, setInternalLoginOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef(null)

  const loginOpen = controlledLoginOpen ?? internalLoginOpen
  const openLogin = () => {
    if (onOpenLogin) onOpenLogin()
    else setInternalLoginOpen(true)
  }
  const closeLogin = () => {
    if (onCloseLogin) onCloseLogin()
    else setInternalLoginOpen(false)
  }

  useEffect(() => {
    if (!sessionUser) setMenuOpen(false)
  }, [sessionUser])

  useEffect(() => {
    if (!menuOpen) return undefined
    const handlePointerDown = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setMenuOpen(false)
      }
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen])

  const account = getAccount(sessionUser)
  const email = getUserEmail(sessionUser)

  if (!sessionUser) {
    return (
      <>
        <button
          id="header-demo-user"
          type="button"
          disabled={busy}
          onClick={openLogin}
          className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
        >
          <LogIn aria-hidden="true" className="size-4" />
          Đăng nhập
        </button>
        {loginOpen && <LoginModal busy={busy} onClose={closeLogin} onLogin={onSelectUser} />}
      </>
    )
  }

  return (
    <div ref={menuRef} className="relative">
      <button
        id="header-demo-user"
        type="button"
        disabled={busy}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        onClick={() => setMenuOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-100 disabled:opacity-60"
      >
        <span className="flex size-5 items-center justify-center rounded-full bg-swap-600 text-white">
          <User aria-hidden="true" className="size-3" />
        </span>
        <span className="max-w-[180px] truncate">{email}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 text-slate-500" />
      </button>

      {menuOpen && (
        <div
          role="menu"
          className="vg-rise absolute right-0 z-[1250] mt-1.5 w-64 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg"
        >
          <div className="border-b border-slate-100 px-2.5 py-2">
            {account?.name && (
              <p className="text-xs font-semibold text-slate-900">{account.name}</p>
            )}
            <p className="flex items-center gap-1.5 truncate text-xs text-slate-500">
              <Mail aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{email}</span>
            </p>
          </div>

          <div className="py-1">
            <p className="px-2.5 py-1 text-[11px] font-medium text-slate-400">Chuyển tài khoản</p>
            {ACCOUNTS.filter((acc) => acc.id !== sessionUser).map((acc) => (
              <button
                key={acc.id}
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={async () => {
                  setMenuOpen(false)
                  await onSelectUser(acc.id)
                }}
                className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-60"
              >
                <span className="truncate font-medium">{acc.email}</span>
              </button>
            ))}
          </div>

          {onLogout && (
            <div className="border-t border-slate-100 pt-1">
              <button
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={async () => {
                  setMenuOpen(false)
                  await onLogout()
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-stop-600 hover:bg-stop-50 disabled:opacity-60"
              >
                <LogOut aria-hidden="true" className="size-3.5" />
                Đăng xuất
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
