import type { ReactNode } from 'react'

/** What a type-ahead offers (`useTypeAhead`), under the field it fills. */
export default function Offers({
  label,
  icon,
  offers,
  className,
  onPick,
}: {
  label: string
  icon: ReactNode
  offers: string[]
  /** How much of the form the list may take. */
  className: string
  onPick: (offer: string) => void
}) {
  if (offers.length === 0) return null
  return (
    <ul
      aria-label={label}
      className={`overflow-y-auto overscroll-contain rounded-md border border-separator bg-surface ${className}`}
    >
      {offers.map(offer => (
        <li key={offer} className="border-b border-separator last:border-b-0">
          <button
            type="button"
            className="flex min-h-touch-min w-full items-center gap-3 px-4 py-2 text-left text-body text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
            onClick={() => onPick(offer)}
          >
            <span className="flex-none text-ink-muted">{icon}</span>
            <span className="min-w-0 truncate">{offer}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
