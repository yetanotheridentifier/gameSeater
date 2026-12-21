import { ActionSheet } from '../dialogs.tsx'
import { ChevronRight, Warning } from '../icons.tsx'
import { firstName, type MoveOption } from './planText.ts'

/** Where to move a player (MovePlayer): each game with their pick, and what the move breaks. */
export default function MovePlayer({
  displayName,
  options,
  onMove,
  onCancel,
}: {
  displayName: string
  options: MoveOption[]
  onMove: (gameId: string | null) => void
  onCancel: () => void
}) {
  const row = 'flex min-h-15 w-full items-center gap-3 px-4 py-2 text-left'
  return (
    <ActionSheet
      title={`Move ${displayName}`}
      text={`Shows ${firstName(displayName)}'s pick and what changes`}
      onCancel={onCancel}
    >
      <ul className="divide-y divide-separator">
        {options.map(({ gameId, name, text: change, problem, current }) => {
          const inside = (
            <span className="min-w-0 flex-1">
              <span className="block text-body wrap-anywhere">{name}</span>
              <span className={`flex items-center gap-1 text-footnote ${problem ? 'text-warning' : 'text-ink-muted'}`}>
                {problem && (
                  <span className="flex-none">
                    <Warning size={16} />
                  </span>
                )}
                {change}
              </span>
            </span>
          )
          return (
            <li key={gameId}>
              {current ? (
                <div className={row}>
                  {inside}
                  <span className="text-footnote text-ink-muted">Current</span>
                </div>
              ) : (
                <button
                  type="button"
                  className={`${row} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus`}
                  onClick={() => onMove(gameId)}
                >
                  {inside}
                  <ChevronRight className="flex-none text-control-border" />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </ActionSheet>
  )
}
