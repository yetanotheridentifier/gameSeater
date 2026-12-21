import { playerRange, type NightDetail as Night, type Suggestion } from '@gameseater/core'
import { useState } from 'react'
import { ApiError } from '../api.ts'
import { ActionSheet } from '../dialogs.tsx'
import { ChevronRight, Dice, Trash } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import StateMessage from '../states/StateMessage.tsx'
import { footerAction, iconButton, listRow, sheetAction } from '../ui.ts'
import { useConfirm } from '../useConfirm.ts'
import GameForm from './GameForm.tsx'
import type { NightsApi } from './Nights.tsx'

type Props = {
  night: Night
  player: StoredPlayer
  api: Pick<NightsApi, 'getNight' | 'listGameNames' | 'suggestGame' | 'editGame' | 'withdrawGame'>
  onChanged: (night: Night) => void
}

/** The night's games (S6), and the sheets that suggest, edit and withdraw one (S8). */
export default function Games({ night, player, api, onChanged }: Props) {
  const { id, secret } = player
  /** What is open: a new game, or one to edit (the player's own) or withdraw (someone else's). */
  const [form, setForm] = useState<'new' | Suggestion | null>(null)
  const [foundId, setFoundId] = useState<string | null>(null)
  const games = night.suggestions
  // Whoever can delete the night is a group admin, who may withdraw any game while the night takes them.
  const canRemove = night.canDelete && night.canSuggest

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

  const withdraw = (game: Suggestion) => change(() => api.withdrawGame({ id, secret }, game.id))

  const shared = {
    games,
    groupId: night.groupId,
    player,
    api,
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
                <GameRow game={game} canRemove={canRemove} onOpen={() => openForm(game)} />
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
      {form && form !== 'new' && form.canEdit && (
        <EditGame
          {...shared}
          game={form}
          onSave={({ name, preferredPlayers, minPlayers, maxPlayers }) =>
            change(() => api.editGame({ id, secret }, form.id, { name, preferredPlayers, minPlayers, maxPlayers }))
          }
          onWithdraw={() => withdraw(form)}
        />
      )}
      {form && form !== 'new' && !form.canEdit && (
        <WithdrawGame name={form.name} onWithdraw={() => withdraw(form)} onCancel={shared.onCancel} />
      )}
    </section>
  )
}

/** Brings the row the duplicate prompt led to into view, and to a screen reader's attention. */
function showRow(row: HTMLLIElement | null) {
  row?.scrollIntoView({ block: 'center' })
  row?.focus({ preventScroll: true })
}

/**
 * A game and how many it takes. The player's own open to edit. Someone else's does not, but a group
 * admin gets a button that withdraws it.
 */
function GameRow({ game, canRemove, onOpen }: { game: Suggestion; canRemove: boolean; onOpen: () => void }) {
  const { min, max } = playerRange(game)
  const players = `${min === max ? min : `${min}–${max}`} players`
  const text = (
    <span className="min-w-0 flex-1">
      <span className="block text-body wrap-anywhere">{game.name}</span>
      <span className="block text-footnote text-ink-muted">{players}</span>
    </span>
  )
  if (!game.canEdit) {
    return (
      <div className={`flex min-h-row-height items-center gap-3 pl-4 ${canRemove ? 'py-1 pr-1' : 'py-2 pr-4'}`}>
        {text}
        {canRemove && (
          <button type="button" aria-label={`Withdraw ${game.name}`} className={`${iconButton} flex-none text-warning`} onClick={onOpen}>
            <Trash size={20} />
          </button>
        )}
      </div>
    )
  }
  return (
    <button type="button" aria-label={`Edit ${game.name}, ${players}`} className={`${listRow} text-ink`} onClick={onOpen}>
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
}: Omit<Parameters<typeof GameForm>[0], 'title' | 'action' | 'game' | 'onSubmit' | 'children'> & {
  game: Suggestion
  onSave: Parameters<typeof GameForm>[0]['onSubmit']
  onWithdraw: () => Promise<void>
}) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <GameForm {...shared} title="Edit game" action="Save" game={game} onSubmit={onSave}>
        <button type="button" className={footerAction} onClick={() => setAsking(true)}>
          <Trash size={20} />
          Withdraw suggestion
        </button>
      </GameForm>
      {asking && <WithdrawGame name={game.name} onWithdraw={onWithdraw} onCancel={() => setAsking(false)} />}
    </>
  )
}

/** The confirmation for withdrawing a game, from Edit game and from an admin's button on its row. */
function WithdrawGame({
  name,
  onWithdraw,
  onCancel,
}: {
  name: string
  onWithdraw: () => Promise<void>
  onCancel: () => void
}) {
  const { busy, failed, confirm } = useConfirm()
  return (
    <ActionSheet
      title={`Withdraw ${name}?`}
      text="Rankings for it are removed."
      message={failed ? "Couldn't save. Try again." : null}
      onCancel={onCancel}
    >
      <button type="button" className={sheetAction('warning')} disabled={busy} onClick={() => confirm(onWithdraw)}>
        <Trash size={20} />
        Withdraw
      </button>
    </ActionSheet>
  )
}
