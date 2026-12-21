import { useId, useState, type ReactNode } from 'react'
import { destructiveButton, primaryButton, scrim, textButton, toast } from './ui.ts'

/**
 * A confirmation at the foot of the screen, as on RotateLink and LeaveGroup: a title, what will
 * happen, the action, and Cancel. A failed action leaves it open with a message.
 */
export function ConfirmDialog({
  title,
  text,
  action,
  destructive,
  failure,
  onCancel,
  onConfirm,
}: {
  title: string
  text: string
  action: string
  destructive?: boolean
  /** What to say when `onConfirm` fails, given the error. */
  failure: (error: unknown) => string
  onCancel: () => void
  onConfirm: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const titleId = useId()
  const textId = useId()

  async function confirm() {
    setBusy(true)
    setFailed(null)
    try {
      await onConfirm()
    } catch (error) {
      setFailed(failure(error))
      setBusy(false)
    }
  }

  return (
    <>
      <div aria-hidden="true" className={scrim} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        onKeyDown={event => event.key === 'Escape' && onCancel()}
        className="fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+--spacing(2))] flex flex-col gap-2"
      >
        <div className="flex flex-col gap-4 rounded-lg bg-surface-raised px-4 pt-6 pb-4">
          <h2 id={titleId} className="text-center text-title">
            {title}
          </h2>
          <p id={textId} className="text-center text-callout text-ink-muted">
            {text}
          </p>
          {failed && (
            <div role="status" className={toast}>
              {failed}
            </div>
          )}
          <button
            type="button"
            className={destructive ? destructiveButton : primaryButton}
            onClick={confirm}
            disabled={busy}
          >
            {action}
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

/**
 * A form that slides over the screen, as on CreateGroup and Rename: Cancel, the title and the action
 * that saves it in the header, and the fields below.
 */
export function FormSheet({
  title,
  label = title,
  action,
  canSubmit,
  onCancel,
  onSubmit,
  children,
}: {
  title: string
  /** The dialog's accessible name, where the title alone is too short to say what it does. */
  label?: string
  action: string
  canSubmit: boolean
  onCancel: () => void
  onSubmit: () => void
  children: ReactNode
}) {
  return (
    <>
      <div aria-hidden="true" className={scrim} />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onSubmit={event => {
          event.preventDefault()
          if (canSubmit) onSubmit()
        }}
        onKeyDown={event => event.key === 'Escape' && onCancel()}
        className="fixed inset-x-0 top-[max(--spacing(16),calc(env(safe-area-inset-top)+--spacing(3)))] bottom-0 flex flex-col rounded-t-lg bg-bg"
      >
        <div className="grid h-14 shrink-0 grid-cols-[96px_minmax(0,1fr)_96px] items-center rounded-t-lg border-b border-separator bg-surface-raised px-2">
          <button type="button" className={`${textButton} justify-start`} onClick={onCancel}>
            Cancel
          </button>
          <h2 className="text-center text-headline">{title}</h2>
          <button type="submit" className={`${textButton} justify-end font-semibold`} disabled={!canSubmit}>
            {action}
          </button>
        </div>
        {children}
      </form>
    </>
  )
}

/** An action sheet, as on MemberActions and CancelNight: a title, a list of actions, and a way out. */
export function ActionSheet({
  title,
  text,
  children,
  message,
  cancel = 'Cancel',
  onCancel,
}: {
  title: string
  /** What will happen, under the title. */
  text?: string
  children: ReactNode
  message?: string | null
  cancel?: string
  onCancel: () => void
}) {
  const titleId = useId()
  return (
    <>
      <div aria-hidden="true" className={scrim} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={event => event.key === 'Escape' && onCancel()}
        // As tall as its actions need, up to the status bar: a longer list scrolls.
        className="pointer-events-none fixed inset-x-2 top-[calc(env(safe-area-inset-top)+--spacing(3))] bottom-[calc(env(safe-area-inset-bottom)+--spacing(2))] flex flex-col justify-end gap-2 *:pointer-events-auto"
      >
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg bg-surface-raised">
          <div className="border-b border-separator p-4 text-center">
            <h2 id={titleId} className="text-headline">
              {title}
            </h2>
            {text && <p className="mt-1 text-footnote text-ink-muted">{text}</p>}
          </div>
          {message && (
            <div role="status" className={`${toast} m-2`}>
              {message}
            </div>
          )}
          <div className="min-h-0 overflow-y-auto overscroll-contain">{children}</div>
        </div>
        <div className="rounded-lg bg-surface-raised">
          <button type="button" className={`${textButton} w-full`} onClick={onCancel} autoFocus>
            {cancel}
          </button>
        </div>
      </div>
    </>
  )
}
