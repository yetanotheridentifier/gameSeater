import { codeSchema, GROUP_LIMITS, groupNameSchema, type CreateGroupBody } from '@gameseater/core'
import { useId, useState, type FormEvent } from 'react'
import { ApiError } from '../api.ts'
import { Warning } from '../icons.tsx'
import { turnstile as defaultTurnstile, type TurnstileSetup } from '../turnstile.ts'
import TurnstileWidget from '../TurnstileWidget.tsx'
import { scrim, textButton, toast } from '../ui.ts'

type Props = {
  turnstile?: TurnstileSetup | undefined
  onCancel: () => void
  /** Creates the group; throws an ApiError when the server refuses. */
  onCreate: (group: CreateGroupBody, turnstileToken: string) => Promise<void>
}

const field =
  'h-13 rounded-md border bg-surface px-4 text-body text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'

/** S14, Create group: a name and the owner-issued creation code (FR-GR-1). */
export default function CreateGroup({ turnstile = defaultTurnstile, onCancel, onCreate }: Props) {
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [codeRefused, setCodeRefused] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [resetSignal, setResetSignal] = useState(0)
  const [id] = useState(() => crypto.randomUUID())
  const nameId = useId()
  const codeId = useId()
  const errorId = useId()

  const parsedName = groupNameSchema.safeParse(name)
  const parsedCode = codeSchema.safeParse(code)
  const canCreate = parsedName.success && parsedCode.success && !!token && !saving

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!parsedName.success || !parsedCode.success || !token || saving) return
    setSaving(true)
    setFailed(false)
    setCodeRefused(false)
    try {
      await onCreate({ id, name: parsedName.data, creationCode: parsedCode.data }, token)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'creation-code') setCodeRefused(true)
      else setFailed(true)
      setSaving(false)
      setResetSignal(signal => signal + 1)
    }
  }

  return (
    <>
      <div aria-hidden="true" className={scrim} />
      <form
        role="dialog"
        aria-modal="true"
        aria-label="New group"
        onSubmit={submit}
        onKeyDown={event => event.key === 'Escape' && onCancel()}
        className="fixed inset-x-0 top-16 bottom-0 flex flex-col rounded-t-lg bg-bg"
      >
        <div className="grid h-14 grid-cols-[96px_minmax(0,1fr)_96px] items-center rounded-t-lg border-b border-separator bg-surface-raised px-2">
          <button type="button" className={`${textButton} justify-start`} onClick={onCancel}>
            Cancel
          </button>
          <h2 className="text-center text-headline">New group</h2>
          <button type="submit" className={`${textButton} justify-end font-semibold`} disabled={!canCreate}>
            Create
          </button>
        </div>
        <div className="flex flex-col gap-6 px-4 py-6">
          <div className="flex flex-col gap-2">
            <label htmlFor={nameId} className="text-callout font-semibold">
              Group name
            </label>
            <input
              id={nameId}
              type="text"
              value={name}
              maxLength={GROUP_LIMITS.nameMax}
              autoCapitalize="words"
              autoFocus
              onChange={event => setName(event.target.value)}
              className={`${field} border-control-border`}
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor={codeId} className="text-callout font-semibold">
              Creation code
            </label>
            <input
              id={codeId}
              type="text"
              value={code}
              maxLength={GROUP_LIMITS.codeInput}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={codeRefused}
              aria-describedby={codeRefused ? errorId : undefined}
              onChange={event => {
                setCode(event.target.value)
                setCodeRefused(false)
              }}
              className={`${field} font-mono ${codeRefused ? 'border-2 border-warning' : 'border-control-border'}`}
            />
            {codeRefused && (
              <p id={errorId} role="status" className="flex items-center gap-2 text-callout text-warning">
                <Warning />
                This code has been used or isn&apos;t valid.
              </p>
            )}
          </div>
          <TurnstileWidget
            turnstile={turnstile}
            onToken={setToken}
            onFailed={() => setFailed(true)}
            resetSignal={resetSignal}
          />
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
