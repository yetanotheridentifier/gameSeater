import { useState } from 'react'

/** Runs a confirmed action, holding the button while it runs and keeping the dialog if it fails. */
export function useConfirm() {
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
