import { User } from 'lucide-react'

const DEMO_USERS = ['USER-A', 'USER-B']

export default function DemoSessionBar({ sessionUser, busy, onSelectUser }) {
  return (
    <div className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs">
      <User aria-hidden="true" className="size-3.5 text-slate-500" />
      <label htmlFor="header-demo-user" className="text-slate-600">
        Phiên demo: