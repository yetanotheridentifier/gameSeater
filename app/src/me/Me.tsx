import { displayNameSchema } from '@gameseater/core'
import { useState, type FormEvent } from 'react'
import type { Api } from '../api.ts'
import { ChevronRight, Trash } from '../icons.tsx'
import NameField from '../onboarding/NameField.tsx'
import type { StoredPlayer } from '../player.ts'
import { destructiveButton, listRow, textButton, toast } from '../ui.ts'

type Props = {
  player: StoredPlayer
  api: Pick<Api, 'renamePlayer' | 'deletePlayer'>
  onRenamed: (displayName: string) => void
  onDeleted: () => void
}

/** S15, Me: the player's name (FR-ID-4) and Delete me (NFR-5). */
export default function Me({ player, api, onRenamed, onDeleted }: Props) {
  const [open, setOpen] = useState<'rename' | 'delete' | null>(null)
  const credentials = { id: player.id, secret: player.secret }

  return (
    <>
      <header className="px-4 pt-[calc(env(safe-area-inset-top)+--spacing(3))]">
        <h1 className="pt-2 pb-4 text-large-title">Me</h1>
      </header>
      <div className="flex flex-col gap-6 px-4">
        <div className="overflow-hidden rounded-md bg-surface">
          <button type="button" className={`${listRow} text-ink`} onClick={() => setOpen('rename')}>
            <span className="min-w-0 flex-1">
              <span className="block text-body">Name</span>
              <span className="block text-footnote text-ink-muted">{player.displayName}</span>
            </span>
            <ChevronRight className="text-control-border" />
          </button>
        </div>
        <div className="overflow-hidden rounded-md bg-surface">
          <button type="button" className={`${listRow} text-warning`} onClick={() => setOpen('delete')}>
            <Trash />
            <span className="min-w-0 flex-1 text-body">Delete me</span>
          </button>
        </div>
      </div>
      {open === 'rename' && (
        <RenameSheet
          current={player.displayName}
          onCancel={() => setOpen(null)}
          onSave={async displayName => {
            const renamed = await api.renamePlayer(credentials, displayName)
            onRenamed(renamed.displayName)
            setOpen(null)
          }}
        />
      )}
      {open === 'delete' && (
        <DeleteDialog
          onCancel={() => setOpen(null)}
          onConfirm={async () => {
            await api.deletePlayer(credentials)
            onDeleted()
          }}
        />
      )}
    </>
  )
}

const scrim = 'fixed inset-0 bg-black/40'

function RenameSheet({
  current,
  onCancel,
  onSave,
}: {
  current: string
  onCancel: () => void
  onSave: (displayName: string) => Promise<void>
}) {
  const [name, setName] = useState(current)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const parsed = displayNameSchema.safeParse(name)
  const canSave = parsed.success && parsed.data !== current && !saving

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!parsed.success || !canSave) return
    setSaving(true)
    setFailed(false)
    try {
      await onSave(parsed.data)
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }

  return (
    <>
      <div aria-hidden="true" className={scrim} />
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Change your name"
        onSubmit={submit}
        onKeyDown={event => event.key === 'Escape' && onCancel()}
        className="fixed inset-x-0 top-16 bottom-0 flex flex-col rounded-t-lg bg-bg"
      >
        <div className="grid h-14 grid-cols-[96px_minmax(0,1fr)_96px] items-center rounded-t-lg border-b border-separator bg-surface-raised px-2">
          <button type="button" className={`${textButton} justify-start`} onClick={onCancel}>
            Cancel
          </button>
          <h2 className="text-center text-headline">Name</h2>
          <button type="submit" className={`${textButton} justify-end font-semibold`} disabled={!canSave}>
            Save
          </button>
        </div>
        <div className="flex flex-col gap-4 px-4 py-6">
          <NameField value={name} onChange={setName} autoFocus />
          {failed && (
            <div role="status" className={toast}>
              Couldn&apos;t save. Your changes are still here.
            </div>
          )}
        </div>
      </form>
    </>
  )
}

function DeleteDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => Promise<void> }) {
  const [deleting, setDeleting] = useState(false)
  const [failed, setFailed] = useState(false)

  async function confirm() {
    setDeleting(true)
    setFailed(false)
    try {
      await onConfirm()
    } catch {
      setFailed(true)
      setDeleting(false)
    }
  }

  return (
    <>
      <div aria-hidden="true" className={scrim} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-me-title"
        aria-describedby="delete-me-text"
        onKeyDown={event => event.key === 'Escape' && onCancel()}
        className="fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+--spacing(2))] flex flex-col gap-2"
      >
        <div className="flex flex-col gap-4 rounded-lg bg-surface-raised px-4 pt-6 pb-4">
          <h2 id="delete-me-title" className="text-center text-title">
            Delete me?
          </h2>
          <p id="delete-me-text" className="text-center text-callout text-ink-muted">
            Removes you from every group and night. This can&apos;t be undone.
          </p>
          {failed && (
            <div role="status" className={toast}>
              Couldn&apos;t delete. Try again.
            </div>
          )}
          <button type="button" className={destructiveButton} onClick={confirm} disabled={deleting}>
            Delete me
          </button>
        </div>
        <div className="rounded-lg bg-surface-raised">
          <button type="button" className={`${textButton} w-full`} onClick={onCancel} autoFocus>
            Cancel
          </button>
        </div>
      </div>
    </>
  )
}
