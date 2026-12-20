import type { ReactNode } from 'react'
import { Calendar, User, Users } from './icons.tsx'

export type Tab = 'nights' | 'groups' | 'me'

const TABS: { tab: Tab; label: string; icon: ReactNode }[] = [
  { tab: 'nights', label: 'Nights', icon: <Calendar /> },
  { tab: 'groups', label: 'Groups', icon: <Users /> },
  { tab: 'me', label: 'Me', icon: <User /> },
]

/** The three bottom tabs (docs/screens.md, Navigation model). */
export default function TabBar({ current, onSelect }: { current: Tab; onSelect: (tab: Tab) => void }) {
  return (
    <nav
      aria-label="Tabs"
      className="grid grid-cols-3 border-t border-separator bg-surface pb-[env(safe-area-inset-bottom)]"
    >
      {TABS.map(({ tab, label, icon }) => (
        <button
          key={tab}
          type="button"
          aria-current={tab === current ? 'page' : undefined}
          onClick={() => onSelect(tab)}
          className={`flex h-tabbar-height flex-col items-center justify-center gap-0.5 text-caption focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus ${tab === current ? 'text-accent' : 'text-ink-muted'}`}
        >
          {icon}
          {label}
        </button>
      ))}
    </nav>
  )
}
