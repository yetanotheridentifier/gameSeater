import { nightIdSchema, nightLink, nightTime, type NightDetail as Night } from '@gameseater/core'
import { useEffect, useState } from 'react'
import { ApiError } from '../api.ts'
import { ActionSheet } from '../dialogs.tsx'
import { Ban, ChevronRight, Link, Pencil, Pin, Share, Trash } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import ScreenHeader, { headerButton } from '../ScreenHeader.tsx'
import { shareLink } from '../shareLink.ts'
import StateMessage from '../states/StateMessage.tsx'
import { listRow, sheetAction, toast } from '../ui.ts'
import NightForm from './NightForm.tsx'
import type { NightsApi } from './Nights.tsx'

type Props = {
  player: StoredPlayer
  /** From the list, or from a share link, so not known to be a real night, or even an ID. */
  nightId: string
  api: Pick<NightsApi, 'getNight' | 'editNight' | 'cancelNight' | 'deleteNight' | 'listLocations'>
  onBack: () => void
}

/**
 * S6, Night: when and where, the share link (FR-GN-6), and Edit night for whoever manages it
 * (FR-GN-4). A night the server does not give this player shows that the link does not work (S16).
 */
export default function NightDetail({ player, nightId, api, onBack }: Props) {
  const { id, secret } = player
  const isId = nightIdSchema.safeParse(nightId).success
  const [night, setNight] = useState<Night | null>(null)
  const [failure, setFailure] = useState<'unavailable' | 'connection' | null>(isId ? null : 'unavailable')
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!isId) return
    api
      .getNight({ id, secret }, nightId)
      .then(setNight, error =>
        setFailure(error instanceof ApiError && error.status === 404 ? 'unavailable' : 'connection'),
      )
  }, [api, id, secret, nightId, isId])

  if (failure === 'unavailable') return <LinkNotWorking onLeave={onBack} />
  if (!night) {
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader title="" onBack={onBack} />
        {failure && (
          <div role="status" className={`${toast} m-4`}>
            Couldn&apos;t load this night. Check your connection.
          </div>
        )}
      </div>
    )
  }

  const { date, time } = nightTime(night.startsAt)
  const deleteNight = async () => {
    await api.deleteNight({ id, secret }, night.id)
    onBack()
  }
  if (night.status === 'cancelled') {
    return <CancelledNight night={night} date={date} time={time} onBack={onBack} onDeleteNight={deleteNight} />
  }

  return (
    <div className="flex h-full flex-col">
      <ScreenHeader
        title={night.groupName}
        onBack={onBack}
        action={
          <button
            type="button"
            aria-label="Share night"
            className={headerButton}
            onClick={async () => setCopied(await shareLink(night.groupName, nightLink(window.location.origin, night.id)))}
          >
            <Share />
          </button>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 pt-4">
        <div>
          <h2 className="text-title">{`${date} · ${time}`}</h2>
          <p className="flex items-center gap-1 text-callout text-ink-muted">
            <span className="flex-none">
              <Pin size={16} />
            </span>
            <span className="min-w-0 wrap-anywhere">{night.location}</span>
          </p>
        </div>
        {copied && (
          <div role="status" className={toast}>
            Copied. Paste it into your group chat.
          </div>
        )}
        {night.canEdit && (
          <div className="overflow-hidden rounded-md bg-surface">
            <button type="button" className={`${listRow} text-accent`} onClick={() => setEditing(true)}>
              <Pencil />
              <span className="min-w-0 flex-1 text-body">Edit night</span>
              <ChevronRight className="text-control-border" />
            </button>
          </div>
        )}
      </div>
      {editing && (
        <EditNight
          night={night}
          player={player}
          api={api}
          onClose={() => setEditing(false)}
          onSave={async edit => {
            setNight(await api.editNight({ id, secret }, night.id, edit))
            setEditing(false)
          }}
          onCancelNight={async () => {
            setNight(await api.cancelNight({ id, secret }, night.id))
            setEditing(false)
          }}
          onDeleteNight={deleteNight}
        />
      )}
    </div>
  )
}

/** Edit night (S7), with Cancel night and, for a group admin, Delete night, each asking first. */
function EditNight({
  night,
  player,
  api,
  onClose,
  onSave,
  onCancelNight,
  onDeleteNight,
}: {
  night: Night
  player: StoredPlayer
  api: Pick<NightsApi, 'listLocations'>
  onClose: () => void
  onSave: (edit: { startsAt: string; location: string }) => Promise<void>
  onCancelNight: () => Promise<void>
  onDeleteNight: () => Promise<void>
}) {
  const [asking, setAsking] = useState<'cancel' | 'delete' | null>(null)
  const { busy, failed, reset, confirm } = useConfirm()

  function ask(what: 'cancel' | 'delete') {
    reset()
    setAsking(what)
  }

  const footerButton =
    'flex min-h-touch-min w-full items-center justify-center gap-2 rounded-md bg-surface text-body text-warning focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'
  const message = failed ? "Couldn't save. Try again." : null

  return (
    <>
      <NightForm
        title="Edit night"
        action="Save"
        night={night}
        player={player}
        api={api}
        onCancel={onClose}
        onSubmit={(_groupId, { startsAt, location }) => onSave({ startsAt, location })}
      >
        <button type="button" className={footerButton} onClick={() => ask('cancel')}>
          <Ban />
          Cancel night
        </button>
        {night.canDelete && (
          <button type="button" className={footerButton} onClick={() => ask('delete')}>
            <Trash size={20} />
            Delete night
          </button>
        )}
      </NightForm>
      {asking === 'cancel' && (
        <ActionSheet
          title="Cancel this night?"
          text={`Everyone in ${night.groupName} will see it's cancelled.`}
          message={message}
          cancel="Keep night"
          onCancel={() => setAsking(null)}
        >
          <button type="button" className={sheetAction('warning')} disabled={busy} onClick={() => confirm(onCancelNight)}>
            <Ban />
            Cancel night
          </button>
        </ActionSheet>
      )}
      {asking === 'delete' && (
        <DeleteNight
          groupName={night.groupName}
          failed={failed}
          busy={busy}
          onConfirm={() => confirm(onDeleteNight)}
          onCancel={() => setAsking(null)}
        />
      )}
    </>
  )
}

/** Runs a confirmed action, holding the button while it runs and keeping the dialog if it fails. */
function useConfirm() {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  return {
    busy,
    failed,
    reset: () => setFailed(false),
    async confirm(action: () => Promise<void>) {
      setBusy(true)
      setFailed(false)
      try {
        await action()
      } catch {
        setFailed(true)
        setBusy(false)
      }
    },
  }
}

/** A cancelled night cannot be edited or restored, but a group admin can still delete it. */
function CancelledNight({
  night,
  date,
  time,
  onBack,
  onDeleteNight,
}: {
  night: Night
  date: string
  time: string
  onBack: () => void
  onDeleteNight: () => Promise<void>
}) {
  const [asking, setAsking] = useState(false)
  const { busy, failed, reset, confirm } = useConfirm()
  return (
    <div className="flex h-full flex-col">
      <ScreenHeader title={night.groupName} onBack={onBack} />
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <span className="text-warning">
          <Ban size={48} />
        </span>
        <h2 className="text-title font-bold">This night is cancelled</h2>
        <p className="text-callout text-ink-muted">{`${date} · ${time} · ${night.location}`}</p>
      </div>
      {night.canDelete && (
        <div className="px-4 pb-[calc(env(safe-area-inset-bottom)+--spacing(4))]">
          <button
            type="button"
            className="flex min-h-touch-min w-full items-center justify-center gap-2 rounded-md bg-surface text-body text-warning focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            onClick={() => {
              reset()
              setAsking(true)
            }}
          >
            <Trash size={20} />
            Delete night
          </button>
        </div>
      )}
      {asking && (
        <DeleteNight
          groupName={night.groupName}
          failed={failed}
          busy={busy}
          onConfirm={() => confirm(onDeleteNight)}
          onCancel={() => setAsking(false)}
        />
      )}
    </div>
  )
}

/** The confirmation for Delete night, from Edit night and from a cancelled night, which cannot be edited. */
function DeleteNight({
  groupName,
  failed,
  busy,
  onConfirm,
  onCancel,
}: {
  groupName: string
  failed: boolean
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <ActionSheet
      title="Delete this night?"
      text={`Removes it for everyone in ${groupName}. This can't be undone.`}
      message={failed ? "Couldn't save. Try again." : null}
      cancel="Keep night"
      onCancel={onCancel}
    >
      <button type="button" className={sheetAction('warning')} disabled={busy} onClick={onConfirm}>
        <Trash size={20} />
        Delete night
      </button>
    </ActionSheet>
  )
}

/** S16 for a night link (docs/design/screens/states/NotFound.png): says nothing about the night. */
function LinkNotWorking({ onLeave }: { onLeave: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-separator bg-surface pt-[env(safe-area-inset-top)]">
        <div className="h-header-height" />
      </div>
      <StateMessage
        icon={<Link size={36} />}
        title="This link doesn't work"
        text="It may be old, or you may no longer be in this group. Ask someone in the group for a new invite."
        action="Go to my nights"
        onAction={onLeave}
      />
    </div>
  )
}
