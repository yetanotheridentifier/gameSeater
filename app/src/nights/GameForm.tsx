import {
  API_LIMITS,
  findSuggestion,
  gameNameSchema,
  PLAYER_COUNT,
  playerRange,
  type CreateSuggestionBody,
  type Suggestion,
} from '@gameseater/core'
import { useId, useState, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { FormSheet } from '../dialogs.tsx'
import { Dice, Info, Minus, Plus, Warning } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import { textField, toast } from '../ui.ts'
import type { NightsApi } from './Nights.tsx'
import Offers from './Offers.tsx'
import { useTypeAhead } from './useTypeAhead.ts'

type Props = {
  title: string
  action: string
  /** Every game on the night, so a name already there is seen as it is typed (FR-GS-3). */
  games: Suggestion[]
  /** The game being edited. */
  game?: Suggestion
  /** The night's group, whose earlier games are offered as a name is typed. */
  groupId: string
  player: StoredPlayer
  api: Pick<NightsApi, 'listGameNames'>
  onCancel: () => void
  /** "Rank it instead": leads to My response, with the game already there ready to rank. */
  onRankGame: (gameId: string) => void
  /** Saves the game. Every attempt carries the same ID, so a retry makes no second one. */
  onSubmit: (game: CreateSuggestionBody) => Promise<void>
  /** What sits at the foot of the sheet, such as Withdraw suggestion. */
  children?: ReactNode
}

/** Best on a new suggestion. */
const USUAL_PLAYERS = 4

/** S8, Suggest and Edit game: the name, and Min, Best and Max players. */
export default function GameForm({
  title,
  action,
  games,
  game,
  groupId,
  player,
  api,
  onCancel,
  onRankGame,
  onSubmit,
  children,
}: Props) {
  const [id] = useState(() => game?.id ?? crypto.randomUUID())
  const [name, setName] = useState(game?.name ?? '')
  const [best, setBest] = useState(game?.preferredPlayers ?? USUAL_PLAYERS)
  // Null while they follow Best.
  const [minPlayers, setMin] = useState(game?.minPlayers ?? null)
  const [maxPlayers, setMax] = useState(game?.maxPlayers ?? null)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const pastNames = useTypeAhead(api.listGameNames, player, groupId)
  const nameId = useId()

  const parsedName = gameNameSchema.safeParse(name)
  const existing = findSuggestion(name, games, game?.id)
  const counts = { preferredPlayers: best, minPlayers, maxPlayers }
  const { min, max } = playerRange(counts)
  const changed =
    !game ||
    parsedName.data !== game.name ||
    best !== game.preferredPlayers ||
    minPlayers !== game.minPlayers ||
    maxPlayers !== game.maxPlayers
  const canSubmit = parsedName.success && !existing && changed && !saving

  /** Best goes anywhere, taking with it a min or max that was set and would be passed. */
  function changeBest(count: number) {
    setBest(count)
    if (minPlayers !== null && minPlayers > count) setMin(count)
    if (maxPlayers !== null && maxPlayers < count) setMax(count)
  }

  async function submit() {
    if (!parsedName.success) return
    setSaving(true)
    setFailure(null)
    try {
      await onSubmit({ id, name: parsedName.data, ...counts })
    } catch (error) {
      setFailure(failureText(error))
      setSaving(false)
    }
  }

  return (
    <FormSheet title={title} action={action} canSubmit={canSubmit} onCancel={onCancel} onSubmit={submit}>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-4 pt-6 pb-[calc(env(safe-area-inset-bottom)+--spacing(2))]">
        <div className="flex shrink-0 flex-col gap-2">
          <label htmlFor={nameId} className="text-callout font-semibold">
            Game
          </label>
          <input
            id={nameId}
            type="text"
            value={name}
            maxLength={API_LIMITS.textFieldMax}
            placeholder="Game name"
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="done"
            onChange={event => {
              setName(event.target.value)
              pastNames.type(event.target.value)
            }}
            onKeyDown={event => {
              // Puts the keyboard and any offers away to show the player counts, rather than adding the
              // game unseen.
              if (event.key !== 'Enter') return
              event.preventDefault()
              event.currentTarget.blur()
              pastNames.close()
            }}
            className={`${textField} border-control-border`}
          />
          {!existing && (
            <Offers
              label="Previous games"
              icon={<Dice size={20} />}
              offers={pastNames.offers}
              // Four rows and part of a fifth, so that the player counts stay in view below.
              className="max-h-55"
              onPick={picked => {
                setName(picked)
                pastNames.close()
              }}
            />
          )}
          {existing && (
            <div role="status" className="flex flex-col gap-3 rounded-md bg-surface px-4 py-3">
              <span className="flex items-start gap-2 text-callout">
                <Info className="flex-none text-accent" />
                <span className="min-w-0 wrap-anywhere">
                  <b className="font-semibold">{existing.name}</b> is already suggested.
                </span>
              </span>
              <button
                type="button"
                className="flex min-h-touch-min items-center justify-center rounded-md border border-accent text-headline text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                onClick={() => onRankGame(existing.id)}
              >
                Rank it instead
              </button>
            </div>
          )}
          {name.trim() !== '' && !parsedName.success && (
            <p role="status" className="flex items-center gap-2 text-callout text-warning">
              <Warning />
              Use letters, numbers and punctuation.
            </p>
          )}
        </div>
        {!existing && (
          <div className="flex shrink-0 flex-col gap-2">
            <span className="text-callout font-semibold">Players</span>
            <div className="flex gap-2">
              <Count
                label="Min"
                value={min}
                automatic={minPlayers === null}
                from={PLAYER_COUNT.min}
                to={best}
                onChange={setMin}
              />
              <Count label="Best" value={best} from={PLAYER_COUNT.min} to={PLAYER_COUNT.max} onChange={changeBest} />
              <Count
                label="Max"
                value={max}
                automatic={maxPlayers === null}
                from={best}
                to={PLAYER_COUNT.max}
                onChange={setMax}
              />
            </div>
            <p className="text-footnote text-ink-muted">Min and max follow Best unless you change them.</p>
          </div>
        )}
        {failure && !existing && (
          <div role="status" className={`${toast} shrink-0`}>
            {failure}
          </div>
        )}
        {children && <div className="mt-auto flex shrink-0 flex-col gap-2">{children}</div>}
      </div>
    </FormSheet>
  )
}

/** What a failed save says. A `duplicate` shows as the prompt instead, once the night has reloaded. */
function failureText(error: unknown): string {
  const code = error instanceof ApiError ? error.code : undefined
  if (code === 'cap-reached') return `This night already has ${API_LIMITS.suggestionsPerNight} games.`
  if (code === 'night-closed') return 'This night no longer takes games.'
  return "Couldn't save. Your changes are still here."
}

/** One player count, `from` to `to`, with a button either side. The buttons are 44 px with a larger hit area. */
function Count({
  label,
  value,
  automatic = false,
  from,
  to,
  onChange,
}: {
  label: string
  value: number
  automatic?: boolean
  from: number
  to: number
  onChange: (value: number) => void
}) {
  const labelId = useId()
  const round =
    'relative flex size-11 items-center justify-center rounded-full border border-control-border bg-surface text-accent before:absolute before:-inset-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-50'
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="flex min-w-0 flex-1 flex-col items-center gap-2 rounded-md bg-surface px-1 py-3"
    >
      <span id={labelId} className="text-footnote font-semibold text-ink-muted">
        {label}
      </span>
      <span aria-live="polite" data-testid="count" className="flex flex-col items-center gap-2">
        <span className={`text-large-title ${automatic ? 'text-ink-muted' : 'text-ink'}`}>{value}</span>
        <span className="min-h-4 text-caption font-normal text-ink-muted">{automatic ? 'auto' : ''}</span>
      </span>
      <span className="flex gap-2">
        <button
          type="button"
          aria-label={`Fewer ${label.toLowerCase()}`}
          className={round}
          disabled={value <= from}
          onClick={() => onChange(value - 1)}
        >
          <Minus />
        </button>
        <button
          type="button"
          aria-label={`More ${label.toLowerCase()}`}
          className={round}
          disabled={value >= to}
          onClick={() => onChange(value + 1)}
        >
          <Plus />
        </button>
      </span>
    </div>
  )
}
