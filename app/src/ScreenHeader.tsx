import type { ReactNode } from 'react'
import { ChevronLeft } from './icons.tsx'

/** An icon-only button in a header, with the 48 by 48 hit area; give it an accessible label. */
export const headerButton =
  'flex size-touch-min items-center justify-center text-accent focus-visible:outline-2 focus-visible:outline-focus'

/** The header of a screen opened from a tab (docs/design/design-system.md, Layout): Back, title, one action. */
export default function ScreenHeader({
  title,
  onBack,
  action,
}: {
  title: string
  onBack: () => void
  action?: ReactNode
}) {
  return (
    <header className="border-b border-separator bg-surface pt-[env(safe-area-inset-top)]">
      <div className="grid h-header-height grid-cols-[88px_minmax(0,1fr)_88px] items-center px-1">
        <button type="button" aria-label="Back" onClick={onBack} className={headerButton}>
          <ChevronLeft />
        </button>
        <h1 className="truncate text-center text-headline">{title}</h1>
        <div className="flex justify-end">{action}</div>
      </div>
    </header>
  )
}
