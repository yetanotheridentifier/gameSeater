import type { Suggestion } from '@gameseater/core'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ActionSheet } from '../dialogs.tsx'
import { Check, ChevronDown, ChevronUp, CircleMinus, CirclePlus, Grip } from '../icons.tsx'
import { sheetAction } from '../ui.ts'
import { playersText } from './nightText.ts'

/** A ranked game. Its rank is its place in the list, so ranks cannot have gaps or ties. */
export type RankedGame = { gameId: string; canTeach: boolean }

type Props = {
  /** Every game on the night. */
  games: Suggestion[]
  ranking: RankedGame[]
  onChange: (ranking: RankedGame[]) => void
  /** The game "Rank it instead" led to: shown and focused, until something changes. */
  foundId?: string | undefined
}

/** A drag under way: which row, how far it has moved, and how tall every row is. */
type Drag = { gameId: string; from: number; dy: number; height: number }
/** Where the finger went down and is now, and how far the list was scrolled. */
type Gesture = { startY: number; y: number; startScroll: number }

/** How close to the edge of the list a drag scrolls it, and by how much each frame, in pixels. */
const EDGE = 48
const SCROLL_STEP = 6

const sectionHeading = 'px-4 pt-4 pb-2 text-footnote tracking-[0.02em] text-ink-muted uppercase'

function moved(ranking: RankedGame[], from: number, to: number): RankedGame[] {
  const rest = ranking.filter((_, i) => i !== from)
  return [...rest.slice(0, to), ranking[from]!, ...rest.slice(to)]
}

/** How far the dragged row is from its place, kept within the list. */
function travelled({ from, height }: Drag, gesture: Gesture, scrollTop: number, count: number): number {
  const dy = gesture.y - gesture.startY + scrollTop - gesture.startScroll
  return Math.min(Math.max(dy, -from * height), (count - 1 - from) * height)
}
const landing = ({ from, dy, height }: Drag) => from + Math.round(dy / height)

/**
 * The player's ranking (FR-RP-2 to 4) and the games left to rank. A game is added with +, and moved by
 * dragging its handle or, by touch, keyboard or screen reader alike, from the sheet its name opens
 * (NFR-9). Each move is announced, and the focus stays with the game.
 */
export default function Ranking({ games, ranking, onChange, foundId }: Props) {
  const [openId, setOpenId] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [heldRow, setDrag] = useState<Drag | null>(null)
  // A game that has gone, or moved, since the drag began is no longer held.
  const drag = heldRow && ranking[heldRow.from]?.gameId === heldRow.gameId ? heldRow : null
  const scroller = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  /** The game whose button takes the focus once it is on screen. */
  const focusNext = useRef(foundId)

  useEffect(() => {
    const id = focusNext.current
    const button = id && scroller.current?.querySelector<HTMLElement>(`[data-game="${id}"]`)
    if (!button) return
    focusNext.current = undefined
    button.scrollIntoView({ block: id === foundId ? 'center' : 'nearest' })
    button.focus({ preventScroll: true })
  })

  // Scrolls the list while a row is held near its top or bottom edge.
  const dragging = drag !== null
  const count = ranking.length
  useEffect(() => {
    if (!dragging) return
    let frame = requestAnimationFrame(function scroll() {
      frame = requestAnimationFrame(scroll)
      const list = scroller.current
      const held = gesture.current
      if (!list || !held) return
      const { top, bottom } = list.getBoundingClientRect()
      const step = held.y < top + EDGE ? -SCROLL_STEP : held.y > bottom - EDGE ? SCROLL_STEP : 0
      const before = list.scrollTop
      list.scrollTop += step
      if (list.scrollTop === before) return
      setDrag(current => current && { ...current, dy: travelled(current, held, list.scrollTop, count) })
    })
    return () => cancelAnimationFrame(frame)
  }, [dragging, count])

  const game = (id: string) => games.find(candidate => candidate.id === id)!
  const unranked = games.filter(({ id }) => !ranking.some(({ gameId }) => gameId === id))
  const openIndex = ranking.findIndex(({ gameId }) => gameId === openId)

  /** Changes the ranking, says what happened, and puts the focus on `focusId`'s button. */
  function change(next: RankedGame[], said: string, focusId?: string) {
    focusNext.current = focusId
    setOpenId(null)
    setAnnouncement(said)
    onChange(next)
  }

  function add(id: string) {
    const at = unranked.findIndex(candidate => candidate.id === id)
    const next = unranked[at + 1] ?? unranked[at - 1]
    change([...ranking, { gameId: id, canTeach: false }], `${game(id).name} is now ${count + 1} of ${count + 1}.`, next?.id ?? id)
  }

  function move(from: number, to: number, focusId?: string) {
    change(moved(ranking, from, to), `${game(ranking[from]!.gameId).name} is now ${to + 1} of ${count}.`, focusId)
  }

  function closeSheet() {
    focusNext.current = openId ?? undefined
    setOpenId(null)
  }

  function startDrag(event: PointerEvent<HTMLElement>, gameId: string, from: number) {
    const row = event.currentTarget.closest('li')
    if (event.button !== 0 || drag || !row) return
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = { startY: event.clientY, y: event.clientY, startScroll: scroller.current?.scrollTop ?? 0 }
    setDrag({ gameId, from, dy: 0, height: row.offsetHeight })
  }

  /** The drag as the pointer now has it; null unless this row is the one held. */
  function follow(event: PointerEvent<HTMLElement>, gameId: string): Drag | null {
    if (drag?.gameId !== gameId || !gesture.current) return null
    gesture.current.y = event.clientY
    return { ...drag, dy: travelled(drag, gesture.current, scroller.current?.scrollTop ?? 0, count) }
  }

  function endDrag(event: PointerEvent<HTMLElement>, gameId: string) {
    const ended = follow(event, gameId)
    if (!ended) return
    gesture.current = null
    setDrag(null)
    if (landing(ended) !== ended.from) move(ended.from, landing(ended))
  }

  /** How many places a drag has moved the row at `index`, on the way to where it would land. */
  function shift(index: number): number {
    if (!drag) return 0
    const to = landing(drag)
    if (index === drag.from) return to - drag.from
    if (index > drag.from && index <= to) return -1
    if (index < drag.from && index >= to) return 1
    return 0
  }

  return (
    <div
      ref={scroller}
      className="mx-4 mb-4 min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain rounded-md"
    >
      <p aria-live="polite" data-testid="announcement" className="sr-only">
        {announcement}
      </p>
      <h2 className={sectionHeading}>Your ranking</h2>
      {count === 0 && (
        <p className="rounded-b-md bg-surface p-4 text-callout text-ink-muted">
          Tap + on a game to rank it. Your first pick is 1.
        </p>
      )}
      {count > 0 && (
        <>
          <ol aria-label="Your ranking" className="overflow-hidden rounded-b-md">
            {ranking.map(({ gameId, canTeach }, index) => {
              const { name } = game(gameId)
              const players = playersText(game(gameId))
              const held = drag?.gameId === gameId
              const places = shift(index)
              return (
                <li
                  key={gameId}
                  className={`flex min-h-15 items-center gap-2 border-b border-separator py-1 pr-1 pl-3 last:border-b-0 ${held ? 'bg-surface-raised' : gameId === foundId ? 'bg-highlight' : 'bg-surface'} ${held ? 'relative z-10 rounded-md shadow-xl' : dragging ? 'motion-safe:transition-transform' : ''}`}
                  style={{
                    transform: held
                      ? `translateY(${drag.dy}px) scale(1.02)`
                      : drag
                        ? `translateY(${places * drag.height}px)`
                        : undefined,
                  }}
                >
                  <span
                    aria-hidden="true"
                    data-testid="rank"
                    className="flex size-7 flex-none items-center justify-center rounded-full bg-accent text-callout font-bold text-on-accent"
                  >
                    {index + places + 1}
                  </span>
                  <button
                    type="button"
                    data-game={gameId}
                    aria-label={`${name}, ranked ${index + 1}, ${players}`}
                    aria-haspopup="dialog"
                    className="flex min-h-touch-min min-w-0 flex-1 flex-col justify-center text-left focus-visible:outline-2 focus-visible:outline-focus"
                    onClick={() => setOpenId(gameId)}
                  >
                    <span className="block max-w-full truncate text-body">{name}</span>
                    <span className="block text-footnote text-ink-muted">{players}</span>
                  </button>
                  <Teach
                    name={name}
                    checked={canTeach}
                    onChange={checked =>
                      onChange(ranking.map(ranked => (ranked.gameId === gameId ? { ...ranked, canTeach: checked } : ranked)))
                    }
                  />
                  {/* For a finger or a mouse only: the name's button does the same for everyone else. */}
                  <span
                    aria-hidden="true"
                    data-testid={`drag ${name}`}
                    className="flex h-touch-min w-11 flex-none cursor-grab touch-none items-center justify-center text-control-border select-none"
                    onPointerDown={event => startDrag(event, gameId, index)}
                    onPointerMove={event => {
                      const followed = follow(event, gameId)
                      if (followed) setDrag(followed)
                    }}
                    onPointerUp={event => endDrag(event, gameId)}
                    onPointerCancel={() => held && setDrag(null)}
                  >
                    <Grip />
                  </span>
                </li>
              )
            })}
          </ol>
          <p className="px-4 pt-2 text-footnote text-ink-muted">
            Teach: tick if you know the rules well enough to explain them.
          </p>
        </>
      )}
      {unranked.length > 0 && (
        <>
          <h2 className={`${sectionHeading} mt-2`}>Not ranked</h2>
          <ul aria-label="Not ranked" className="overflow-hidden rounded-b-md">
            {unranked.map(candidate => (
              <li key={candidate.id} className="border-b border-separator last:border-b-0">
                <button
                  type="button"
                  data-game={candidate.id}
                  aria-label={`Rank ${candidate.name}`}
                  className={`flex min-h-row-height w-full items-center gap-3 px-4 py-1 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus ${candidate.id === foundId ? 'bg-highlight' : 'bg-surface'}`}
                  onClick={() => add(candidate.id)}
                >
                  <span className="flex-none text-accent">
                    <CirclePlus />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-body wrap-anywhere">{candidate.name}</span>
                    <span className="block text-footnote text-ink-muted">{playersText(candidate)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {openId && openIndex >= 0 && (
        <ActionSheet title={`${game(openId).name} · ranked ${openIndex + 1}`} onCancel={closeSheet}>
          <button
            type="button"
            className={sheetAction('accent')}
            disabled={openIndex === 0}
            onClick={() => move(openIndex, openIndex - 1, openId)}
          >
            <ChevronUp />
            Move up
          </button>
          <button
            type="button"
            className={sheetAction('accent')}
            disabled={openIndex === count - 1}
            onClick={() => move(openIndex, openIndex + 1, openId)}
          >
            <ChevronDown />
            Move down
          </button>
          <button
            type="button"
            className={sheetAction('warning')}
            onClick={() =>
              change(
                ranking.filter(({ gameId }) => gameId !== openId),
                `${game(openId).name} is no longer ranked.`,
                openId,
              )
            }
          >
            <CircleMinus />
            Remove from ranking
          </button>
        </ActionSheet>
      )}
    </div>
  )
}

/** Can teach (FR-RP-4): a real checkbox under the design's box, with a 48 px hit area. */
function Teach({ name, checked, onChange }: { name: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="relative flex min-h-touch-min min-w-touch-min flex-none cursor-pointer flex-col items-center justify-center gap-0.5">
      <input
        type="checkbox"
        aria-label={`Can teach ${name}`}
        checked={checked}
        onChange={event => onChange(event.target.checked)}
        className="peer absolute inset-0 size-full cursor-pointer opacity-0"
      />
      <span
        className={`flex size-6 items-center justify-center rounded-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus ${checked ? 'bg-accent text-on-accent' : 'border-2 border-control-border bg-surface'}`}
      >
        {checked && <Check size={16} strokeWidth={3} />}
      </span>
      <span className="text-caption font-semibold text-ink-muted">Teach</span>
    </label>
  )
}
