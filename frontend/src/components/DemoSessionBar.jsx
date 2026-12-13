import { Link2, LogOut, User } from 'lucide-react'
import { getGoogleLoginUrl } from '../lib/driverAuthApi.js'

const DEMO_USERS = ['USER-A', 'USER-B']

export default function DemoSessionBar({
  sessionUser,
  driverProfile,
  partnerLinks = [],
  authConfig,
  busy,
  onSelectUser,
  onOpenPartnerModal,
  onLogout,
}) {
  const isGoogleUser = driverProfile?.auth_provider === 'google'
  const googleConfigured = Boolean(authConfig?.google_oauth_configured)
  const partnerDemoEnabled = authConfig?.partner_link_demo_enabled !== false

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {isGoogleUser ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1">
          {driverProfile.avatar_url ? (
            <img
              src={driverProfile.avatar_url}
              alt=""
              referrerPolicy="no-referrer"
              className="size-4 rounded-full object-cover"
            />
          ) : (
            <User aria-hidden="true" className="size-3.5 text-emerald-700" />
          )}
          <span className="max-w-[140px] truncate font-semibold text-emerald-950" title={driverProfile.email || driverProfile.display_name}>
            {driverProfile.display_name}
          </span>
          {partnerDemoEnabled && onOpenPartnerModal && (
            <button
              type="button"
              disabled={busy}
              onClick={onOpenPartnerModal}
              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-60"
            >
              <Link2 aria-hidden="true" className="size-3" />
              Đối tác ({partnerLinks.length})
            </button>
          )}
          {onLogout && (
            <button
              type="button"
              disabled={busy}
              onClick={onLogout}
              title="Đăng xuất"
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
            >
              <LogOut aria-hidden="true" className="size-3" />
              Thoát
            </button>
          )}
        </div>
      ) : (
        <>
          <a
            href={googleConfigured ? getGoogleLoginUrl() : undefined}
            aria-disabled={!googleConfigured || busy}
            onClick={(e) => {
              if (!googleConfigured || busy) e.preventDefault()
            }}
            title={
              googleConfigured
                ? 'Đăng nhập tài xế bằng tài khoản Google (OAuth 2.0)'
                : 'Cần cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET & DATABASE_URL trong .env'
            }
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${
              googleConfigured && !busy
                ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                : 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
            }`}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5 shrink-0">
              <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.7-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
              <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-3l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1C3.3 21.3 7.3 24 12 24z" />
              <path fill="#FBBC05" d="M5.3 14.2c-.2-.7-.4-1.4-.4-2.2s.1-1.5.4-2.2V6.7H1.3C.5 8.3 0 10.1 0 12s.5 3.7 1.3 5.3l4-3.1z" />
              <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4C18 1.2 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.7l4 3.1c.9-2.9 3.6-5 6.7-5z" />
            </svg>
            Đăng nhập Google
          </a>
          {sessionUser && partnerDemoEnabled && onOpenPartnerModal && (
            <button
              type="button"
              disabled={busy}
              onClick={onOpenPartnerModal}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-60"
            >
              <Link2 aria-hidden="true" className="size-3" />
              Đối tác ({partnerLinks.length})
            </button>
          )}
        </>
      )}

      <div className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs">
        <User aria-hidden="true" className="size-3.5 text-slate-500" />
        <label htmlFor="header-demo-user" className="text-slate-600">
          Phiên demo:
        </label>
        <select
          id="header-demo-user"
          disabled={busy}
          value={DEMO_USERS.includes(sessionUser) ? sessionUser : ''}
          onChange={(e) => {
            if (e.target.value) onSelectUser(e.target.value)
          }}
          className="num rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-900 disabled:opacity-60"
        >
          <option value="">{isGoogleUser ? 'Google' : 'Chưa chọn'}</option>
          {DEMO_USERS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}
