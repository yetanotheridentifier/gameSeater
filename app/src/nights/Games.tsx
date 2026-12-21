import { playerRange, type NightDetail as Night, type Suggestion } from '@gameseater/core'
import { useState } from 'react'
import { ApiError } from '../api.ts'
import { ActionSheet } from '../dialogs.tsx'
import { ChevronRight, Dice, Trash } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import StateMessage from '../states/StateMessage.tsx'
import { footerAction, listRow, sheetAction } from '../ui.ts'
import { useConfirm } from '../useConfirm.ts'
import GameForm from './GameForm.tsx'
import type { NightsApi } from './Nights.tsx'

type Props = {
  night: Night
  player: StoredPlayer
  api: Pick<NightsApi, 'getNight' | 'suggestGame' | 'editGame' | 'withdrawGame'>
  onChanged: (night: Night) => void
}

/** The night's games (S6), and the sheets that suggest, edit and withdraw one (S8). */
export default function Games({ night, player: { id, secret }, api, onChanged }: Props) {
  const [form, setForm] = useState<'new' | Suggestion | null>(null)
  const [foundId, setFoundId] = useState<string | null>(null)
  const games = night.suggestions

  function openForm(what: 'new' | Suggestion) {
    setFoundId(null)
    setForm(what)
  }

  /** Saves a change and shows the night it leaves. A refusal means the night moved on, so shows that. */
  async function change(save: () => Promise<Night>) {
    try {
      onChanged(await save())
      setForm(null)
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) onChanged(await api.getNight({ id, secret }, night.id))
      throw error
    }
  }

  const shared = {
    games,
    onCancel: () => setForm(null),
    onShowGame: (gameId: string) => {
      setForm(null)
      setFoundId(gameId)
    },
  }

  return (
    <section aria-label="Games suggested" className="flex min-h-0 flex-1 flex-col">
      {games.length > 0 ? (
        <>
          <div className="flex items-center justify-between pr-2 pl-4">
            <h3 className="text-footnote tracking-[0.02em] text-ink-muted uppercase">{`Games · ${games.length}`}</h3>
            {night.canSuggest && (
              <button
                type="button"
                className="flex min-h-touch-min items-center px-2 text-callout text-accent focus-visible:outline-2 focus-visible:outline-focus"
                onClick={() => openForm('new')}
              >
                Suggest
              </button>
            )}
          </div>
          <ul
            aria-label="Games"
            className={`mb-4 min-h-0 overflow-y-auto overscroll-contain rounded-md bg-surface ${night.canSuggest ? '' : 'mt-2'}`}
          >
            {games.map(game => (
              <li
                key={game.id}
                ref={game.id === foundId ? showRow : undefined}
                tabIndex={-1}
                className={`border-b border-separator last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus ${game.id === foundId ? 'bg-highlight' : ''}`}
              >
                <GameRow game={game} onEdit={() => openForm(game)} />
              </li>
            ))}
          </ul>
        </>
      ) : night.canSuggest ? (
        <StateMessage
          icon={<Dice size={36} />}
          title="No games yet"
          text="Suggest the first one."
          action="Suggest a game"
          onAction={() => openForm('new')}
        />
      ) : (
        <p className="m-auto text-body text-ink-muted">No games were suggested.</p>
      )}
      {form === 'new' && (
        <GameForm
          {...shared}
          title="Suggest"
          action="Add"
          onSubmit={game => change(() => api.suggestGame({ id, secret }, night.id, game))}
        />
      )}
      {form && form !== 'new' && (
        <EditGame
          {...shared}
          game={form}
          onSave={({ name, preferredPlayers, minPlayers, maxPlayers }) =>
            change(() => api.editGame({ id, secret }, form.id, { name, preferredPlayers, minPlayers, maxPlayers }))
          }
          onWithdraw={() => change(() => api.withdrawGame({ id, secret }, form.id))}
        />
      )}
    </section>
  )
}

/** Brings the row the duplicate prompt led to into view, and to a screen reader's attention. */
function showRow(row: HTMLLIElement | null) {
  row?.scrollIntoView({ block: 'center' })
  row?.focus({ preventScroll: true })
}

/** A game and how many it takes. The player's own open to edit; the others are not buttons. */
function GameRow({ game, onEdit }: { game: Suggestion; onEdit: () => void }) {
  const { min, max } = playerRange(game)
  const players = `${min === max ? min : `${min}–${max}`} players`
  const text = (
    <span className="min-w-0 flex-1">
      <span className="block text-body wrap-anywhere">{game.name}</span>
      <span className="block text-footnote text-ink-muted">{players}</span>
    </span>
  )
  if (!game.canEdit) return <div className="flex min-h-row-height items-center px-4 py-2">{text}</div>
  return (
    <button type="button" aria-label={`Edit ${game.name}, ${players}`} className={`${listRow} text-ink`} onClick={onEdit}>
      {text}
      <ChevronRight className="flex-none text-control-border" />
    </button>
  )
}

/** Edit game (S8), with Withdraw suggestion, which asks first. */
function EditGame({
  game,
  onSave,
  onWithdraw,
  ...shared
}: Pick<Parameters<typeof GameForm>[0], 'games' | 'onCancel' | 'onShowGame'> & {
  game: Suggestion
  onSave: Parameters<typeof GameForm>[0]['onSubmit']
  onWithdraw: () => Promise<void>
}) {
  const [asking, setAsking] = useState(false)
  const { busy, failed, reset, confirm } = useConfirm()
  return (
    <>
      <GameForm {...shared} title="Edit game" action="Save" game={game} onSubmit={onSave}>
        <button
          type="button"
          className={footerAction}
          onClick={() => {
            reset()
            setAsking(true)
          }}
        >
          <Trash size={20} />
          Withdraw suggestion
        </button>
      </GameForm>
      {asking && (
        <ActionSheet
          title={`Withdraw ${game.name}?`}
          text="Rankings for it are removed."
          message={failed ? "Couldn't save. Try again." : null}
          onCancel={() => setAsking(false)}
        >
          <button type="button" className={sheetAction('warning')} disabled={busy} onClick={() => confirm(onWithdraw)}>
            <Trash size={20} />
            Withdraw
          </button>
        </ActionSheet>
      )}
    </>
  )
}
