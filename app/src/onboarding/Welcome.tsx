import { displayNameSchema, findDuplicateName, nameKey } from '@gameseater/core'
import { useRef, useState, type FormEvent } from 'react'
import { ApiError, type Api } from '../api.ts'
import { Info, Mark } from '../icons.tsx'
import { clearPlayer, loadPlayer, newCredentials, savePlayer, type StoredPlayer } from '../player.ts'
import { turnstile as defaultTurnstile, type TurnstileSetup } from '../turnstile.ts'
import TurnstileWidget from '../TurnstileWidget.tsx'
import { primaryButton, textButton, toast } from '../ui.ts'
import NameField from './NameField.tsx'

type Props = {
  api: Pick<Api, 'registerPlayer'>
  /** The Turnstile widget's site key and loader; tests pass a stand-in. */
  turnstile?: TurnstileSetup
  /**
   * The group an invite link is joining, when there is one: its name heads the screen and its
   * members' names are checked for a match (FR-ID-3).
   */
  group?: { name: string; memberNames: readonly string[] }
  onRegistered: (player: StoredPlayer) => void
}

/** A registration this device started but the server has not confirmed, to retry as it was. */
function pendingPlayer(): StoredPlayer | null {
  const stored = loadPlayer()
  return stored && !stored.registered ? stored : null
}

/** S1, Welcome and display name. */
export default function Welcome({ api, turnstile = defaultTurnstile, group, onRegistered }: Props) {
  const [name, setName] = useState(() => pendingPlayer()?.displayName ?? '')
  const [warnedKey, setWarnedKey] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [checkFailed, setCheckFailed] = useState(false)
  const [resetSignal, setResetSignal] = useState(0)
  const field = useRef<HTMLInputElement>(null)

  const parsed = displayNameSchema.safeParse(name)
  const duplicate = parsed.success && group ? findDuplicateName(parsed.data, group.memberNames) : undefined
  const warning = duplicate !== undefined && parsed.success && warnedKey === nameKey(parsed.data)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!parsed.success || saving || !token) return
    if (duplicate !== undefined && !warning) {
      setWarnedKey(nameKey(parsed.data))
      return
    }
    const pending = pendingPlayer()
    const credentials = pending ? { id: pending.id, secret: pending.secret } : newCredentials()
    // Stored before the request, so a registration whose answer is lost is retried, not duplicated.
    savePlayer({ ...credentials, displayName: parsed.data, registered: false })
    setSaving(true)
    setFailed(false)
    try {
      const registered = await api.registerPlayer(credentials, parsed.data, token)
      const player = { ...credentials, displayName: registered.displayName, registered: true }
      savePlayer(player)
      onRegistered(player)
    } catch (error) {
      // Another device holds this ID (vanishingly unlikely): the next try makes a new identity.
      if (error instanceof ApiError && error.status === 409) clearPlayer()
      setFailed(true)
      setSaving(false)
      // The token may have been spent: the next try needs a fresh one.
      setResetSignal(signal => signal + 1)
    }
  }

  function chooseAnotherName() {
    setName('')
    setWarnedKey(null)
    field.current?.focus()
  }

  return (
    <main className="flex h-app flex-col px-6 pt-[calc(env(safe-area-inset-top)+--spacing(3))] pb-[calc(env(safe-area-inset-bottom)+--spacing(2))]">
      <div className="flex flex-1 flex-col items-center justify-center gap-4">
        <Mark />
        <h1 className="text-center text-large-title">{group ? `Join ${group.name}` : 'gameSeater'}</h1>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4 pb-2">
        <NameField value={name} onChange={setName} placeholder="e.g. Sam K" inputRef={field}>
          {warning && group && (
            <div role="status" className="flex items-start gap-2 text-callout">
              <Info className="shrink-0 text-accent" />
              <span>
                {group.name} already has a {duplicate}. You can still continue.
              </span>
            </div>
          )}
        </NameField>
        <TurnstileWidget
          turnstile={turnstile}
          onToken={setToken}
          onFailed={() => setCheckFailed(true)}
          resetSignal={resetSignal}
        />
        {checkFailed && (
          <div role="status" className={toast}>
            Couldn&apos;t check this device. Check your connection and reload the page.
          </div>
        )}
        {failed && (
          <div role="status" className={toast}>
            Couldn&apos;t save. Your changes are still here.
          </div>
        )}
        <button type="submit" className={primaryButton} disabled={!parsed.success || saving || !token}>
          Continue
        </button>
        {warning && (
          <button type="button" className={textButton} onClick={chooseAnotherName}>
            Use a different name
          </button>
        )}
      </form>
    </main>
  )
}
