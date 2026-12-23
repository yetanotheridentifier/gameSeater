import type { NightDetail as Night, Suggestion } from '@gameseater/core'
import { useState } from 'react'
import { ApiError } from '../api.ts'
import { ActionSheet } from '../dialogs.tsx'
import { ChevronRight, Dice, GraduationCap, Trash, Warning } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import StateMessage from '../states/StateMessage.tsx'
import { footerAction, iconButton, listRow, sheetAction } from '../ui.ts'
import { useConfirm } from '../useConfirm.ts'
import GameForm from './GameForm.tsx'
import type { NightsApi } from './Nights.tsx'
import { playersText } from './nightText.ts'

type Props = {
  night: Night
  player: StoredPlayer
  api: Pick<NightsApi, 'getNight' | 'listGameNames' | 'suggestGame' | 'editGame' | 'withdrawGame'>
  onChanged: (night: Night) => void
  /** "Rank it instead", for a game that is already suggested. */
  onRankGame: (gameId: string) => void
}

/** The night's games (S6), and the sheets that suggest, edit and withdraw one (S8). */
export default function Games({ night, player, api, onChanged, onRankGame }: Props) {
  const { id, secret } = player
  /** What is open: a new game, or one to edit (the player's own) or withdraw (someone else's). */
  const [form, setForm] = useState<'new' | Suggestion | null>(null)
  const games = night.suggestions
  // Whoever can delete the night is a group admin, who may withdraw any game while the night takes them.
  const canRemove = night.canDelete && night.canRespond
  // Only a Yes suggests (FR-GS-1): a Maybe, a No or no answer is told what to answer.
  const askYes = night.canRespond && !night.canSuggest
  const ASK_YES = night.status === 'finding_date' ? 'Answer Yes to a date to suggest a game.' : 'Answer Yes to suggest a game.'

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
    onRankGame,
  }

  return (
    <section aria-label="Games suggested" className={`flex flex-1 flex-col ${games.length > 0 ? 'min-h-38' : 'min-h-fit'}`}>
      {games.length > 0 ? (
        <>
          <div className="flex items-center justify-between pr-2 pl-4">
            <h3 className="text-footnote tracking-[0.02em] text-ink-muted uppercase">{`Games · ${games.length}`}</h3>
            {askYes && <p className="min-w-0 py-2 pl-2 text-right text-footnote text-ink-muted">{ASK_YES}</p>}
            {night.canSuggest && (
              <button
                type="button"
                className="flex min-h-touch-min items-center px-2 text-callout text-accent focus-visible:outline-2 focus-visible:outline-focus"
                onClick={() => setForm('new')}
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
              <li key={game.id} className="border-b border-separator last:border-b-0">
                <GameRow game={game} canRemove={canRemove} onOpen={() => setForm(game)} />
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
          onAction={() => setForm('new')}
        />
      ) : (
        <div className="m-auto flex flex-col gap-1 px-4 text-center text-body text-ink-muted">
          <p>No games were suggested.</p>
          {askYes && <p className="text-footnote">{ASK_YES}</p>}
        </div>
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

/**
 * A game, how many it takes, and how many ranked it and can teach it (FR-RP-6). The player's own open to
 * edit. Someone else's does not, but a group admin gets a button that withdraws it.
 */
function GameRow({ game, canRemove, onOpen }: { game: Suggestion; canRemove: boolean; onOpen: () => void }) {
  const players = playersText(game)
  const text = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-body wrap-anywhere">{game.name}</span>
        <span className="block text-footnote text-ink-muted">{`Ranked by ${game.rankedBy} · ${players}`}</span>
      </span>
      {game.teachers > 0 ? (
        <span className="flex flex-none items-center gap-1 text-footnote text-ink-muted">
          <GraduationCap />
          {game.teachers}
          <span className="sr-only"> can teach</span>
        </span>
      ) : (
        <span className="flex flex-none items-center gap-1 text-footnote text-warning">
          <Warning size={18} />
          No teacher
        </span>
      )}
    </>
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
  const teachers = game.teachers > 0 ? `${game.teachers} can teach` : 'no teacher'
  return (
    <button
      type="button"
      aria-label={`Edit ${game.name}, ranked by ${game.rankedBy}, ${players}, ${teachers}`}
      className={`${listRow} text-ink`}
      onClick={onOpen}
    >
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
