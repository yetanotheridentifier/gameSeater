import { useEffect, useState } from 'react'
import type { Credentials } from '../api.ts'

/** How long typing pauses before the group's earlier entries are asked for, in milliseconds. */
const TYPING_PAUSE = 200

/**
 * What the group used before that starts with what is typed, for `Offers` to list: past locations
 * (FR-GN-2) and game names. It looks up only what was typed, never what was picked or already there, so
 * call `type` from the field's change event and `close` when an offer is picked. Offers are a
 * convenience: when they cannot be had, the field works without them.
 */
export function useTypeAhead(
  list: (credentials: Credentials, groupId: string, typed: string) => Promise<string[]>,
  { id, secret }: Credentials,
  groupId: string,
) {
  const [typed, setTyped] = useState('')
  const [found, setFound] = useState<{ groupId: string; offers: string[] } | null>(null)
  const start = typed.trim()

  useEffect(() => {
    if (!start) return
    let current = true
    const timer = setTimeout(() => {
      list({ id, secret }, groupId, start).then(
        offers => current && setFound({ groupId, offers: offers.filter(offer => offer !== start) }),
        () => {},
      )
    }, TYPING_PAUSE)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [list, id, secret, groupId, start])

  function close() {
    setTyped('')
    setFound(null)
  }

  return {
    offers: found?.groupId === groupId ? found.offers : [],
    type: (value: string) => (value.trim() ? setTyped(value) : close()),
    close,
  }
}
