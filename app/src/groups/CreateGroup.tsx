import { codeSchema, GROUP_LIMITS, groupNameSchema, type CreateGroupBody } from '@gameseater/core'
import { useId, useState } from 'react'
import { ApiError } from '../api.ts'
import { FormSheet } from '../dialogs.tsx'
import { Warning } from '../icons.tsx'
import { turnstile as defaultTurnstile, type TurnstileSetup } from '../turnstile.ts'
import TurnstileWidget from '../TurnstileWidget.tsx'
import { textField, toast } from '../ui.ts'

type Props = {
  turnstile?: TurnstileSetup | undefined
  onCancel: () => void
  /** Creates the group; throws an ApiError when the server refuses. */
  onCreate: (group: CreateGroupBody, turnstileToken: string) => Promise<void>
}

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

  async function submit() {
    if (!parsedName.success || !parsedCode.success || !token) return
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
    <FormSheet title="New group" action="Create" canSubmit={canCreate} onCancel={onCancel} onSubmit={submit}>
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
            className={`${textField} border-control-border`}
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
            className={`${textField} font-mono ${codeRefused ? 'border-2 border-warning' : 'border-control-border'}`}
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
    </FormSheet>
  )
}
