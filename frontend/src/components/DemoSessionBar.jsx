import { User } from 'lucide-react'

const DEMO_USERS = ['USER-A', 'USER-B']

export default function DemoSessionBar({ sessionUser, busy, onSelectUser }) {
  return (
    <div className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs">
      <User aria-hidden="true" className="size-3.5 text-slate-500" />
      <label htmlFor="header-demo-user" className="text-slate-600">
        Phiên demo:
      </label>
      <select
        id="header-demo-user"
        disabled={busy}
        value={sessionUser ?? ''}
        onChange={(e) => {
          if (e.target.value) onSelectUser(e.target.value)
        }}
        className="num rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-900 disabled:opacity-60"
      >
        <option value="">Chưa chọn</option>
        {DEMO_USERS.map((u) => (
          <option key={u} value={u}>
            {u}
          </option>
        ))}
      </select>
    </div>
  )
}
