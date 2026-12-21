import { useId, useState, type ReactNode } from 'react'
import { destructiveButton, primaryButton, scrim, textButton, toast } from '../ui.ts'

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

/** An action sheet, as on MemberActions: a title, a list of actions, and Cancel. */
export function ActionSheet({
  title,
  children,
  message,
  onCancel,
}: {
  title: string
  children: ReactNode
  message?: string | null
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
        className="fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+--spacing(2))] flex flex-col gap-2"
      >
        <div className="flex flex-col overflow-hidden rounded-lg bg-surface-raised">
          <h2 id={titleId} className="border-b border-separator py-4 text-center text-headline">
            {title}
          </h2>
          {message && (
            <div role="status" className={`${toast} m-2`}>
              {message}
            </div>
          )}
          {children}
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
