import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Link2, LogIn, LogOut, User, X } from 'lucide-react'
import { getGoogleLoginUrl } from '../lib/driverAuthApi.js'
import { ACCOUNTS, getUserEmail } from '../lib/searchOptions.js'

function LoginDialog({ busy, config, configFailed, onRetryConfig, onClose, onSelectUser }) {
  const panel = useRef(null)
  const title = useId()
  const [error, setError] = useState('')

  useEffect(() => {
    const dialog = panel.current
    const previous = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      requestAnimationFrame(() => {
        if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
      })
    }
  }, [])

  async function selectUser(userId) {
    setError('')
    if (await onSelectUser(userId)) onClose()
    else setError('Không thể đăng nhập tài khoản demo. Vui lòng thử lại.')
  }

  return (
    <dialog ref={panel} aria-labelledby={title}
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
      className="m-auto w-[calc(100%-1.5rem)] max-w-sm rounded-xl bg-white p-5 shadow-xl backdrop:bg-slate-900/50">
      <div className="flex items-start justify-between gap-4">
        <h2 id={title} className="text-base font-semibold text-slate-900">Đăng nhập Vinergy</h2>
        <button type="button" autoFocus disabled={busy} onClick={onClose} aria-label="Đóng hộp thoại đăng nhập"
          className="rounded p-1.5 text-slate-600 hover:bg-slate-100"><X aria-hidden="true" size={16} /></button>
      </div>
      {configFailed && <div role="alert" className="mt-3 text-sm">Không tải được phương thức đăng nhập.
        <button type="button" className="ml-2 underline" onClick={onRetryConfig}>Thử tải lại</button>
      </div>}
      {!config && !configFailed && <p role="status" className="mt-3 text-sm">Đang tải phương thức đăng nhập…</p>}
      {config?.google_oauth_configured && (busy
        ? <span className="mt-3 block text-sm">Đăng nhập Google</span>
        : <a href={getGoogleLoginUrl()} className="mt-3 block rounded-md border border-slate-300 p-2.5 text-sm font-medium hover:bg-slate-50">Đăng nhập Google</a>)}
      {config?.demo_login_enabled && (
        <fieldset className="mt-4 space-y-2" disabled={busy}>
          <legend className="text-xs font-semibold text-slate-600">Tài khoản demo</legend>
          {ACCOUNTS.map(account => (
            <button key={account.id} type="button" onClick={() => selectUser(account.id)}
              className="block w-full rounded-md border border-slate-300 p-2.5 text-left text-sm hover:bg-slate-50">
              {account.email}
            </button>
          ))}
        </fieldset>
      )}
      {config && !config.google_oauth_configured && !config.demo_login_enabled &&
        <p className="mt-3 text-sm">Hiện chưa có phương thức đăng nhập khả dụng.</p>}
      {error && <p role="alert" className="mt-3 text-sm text-stop-600">{error}</p>}
    </dialog>
  )
}

export default function DemoSessionBar({
  profile, config, configFailed, onRetryConfig, busy, onSelectUser, onLogout,
  linksCount, onOpenPartner, loginOpen, onOpenLogin, onCloseLogin,
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menu = useRef(null)
  const menuId = useId()

  useEffect(() => {
    if (!menuOpen) return
    const closeOutside = event => { if (!menu.current?.contains(event.target)) setMenuOpen(false) }
    const closeOnEscape = event => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        menu.current?.querySelector('button')?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  const display = profile?.email || getUserEmail(profile?.user_id)
  const openLogin = () => { setMenuOpen(false); onOpenLogin() }

  return (
    <>
      <div ref={menu} className="relative">
        <button type="button" id="header-demo-user" disabled={busy}
          aria-expanded={profile ? menuOpen : undefined} aria-controls={profile && menuOpen ? menuId : undefined}
          onClick={profile ? () => setMenuOpen(open => !open) : openLogin}
          className="inline-flex max-w-full items-center gap-2 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-60">
          {profile ? <User aria-hidden="true" size={16} /> : <LogIn aria-hidden="true" size={16} />}
          <span className="max-w-[170px] truncate">{profile ? display : 'Đăng nhập'}</span>
          {profile && <ChevronDown aria-hidden="true" size={14} />}
        </button>
        {profile && menuOpen && (
          <div id={menuId} className="absolute right-0 z-[1250] mt-1.5 w-64 space-y-1 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
            {(config?.demo_login_enabled || config?.google_oauth_configured) &&
              <button type="button" className="block w-full rounded p-2 text-left text-sm hover:bg-slate-50" disabled={busy} onClick={openLogin}>Chuyển tài khoản</button>}
            {config?.partner_link_demo_enabled && (
              <button type="button" className="flex w-full items-center gap-2 rounded p-2 text-left text-sm hover:bg-slate-50" disabled={busy}
                onClick={() => { setMenuOpen(false); onOpenPartner() }}>
                <Link2 aria-hidden="true" size={16} /> Đối tác mô phỏng ({linksCount})
              </button>
            )}
            <button type="button" disabled={busy} className="flex w-full items-center gap-2 rounded p-2 text-left text-sm text-stop-600 hover:bg-slate-50"
              onClick={() => { setMenuOpen(false); onLogout() }}>
              <LogOut aria-hidden="true" size={16} /> Đăng xuất
            </button>
          </div>
        )}
      </div>
      {loginOpen && <LoginDialog busy={busy} config={config} configFailed={configFailed}
        onRetryConfig={onRetryConfig} onClose={onCloseLogin} onSelectUser={onSelectUser} />}
    </>
  )
}
