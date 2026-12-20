import { useEffect, useRef } from 'react'
import type { TurnstileApi, TurnstileSetup } from './turnstile.ts'

type Props = {
  turnstile: TurnstileSetup
  /** A token to send with the request, or null when there is none (not yet, expired, or spent). */
  onToken: (token: string | null) => void
  /** The check cannot run: no site key, the script did not load, or the widget gave up. */
  onFailed: () => void
  /** Change it to ask for a fresh token, after the last one was sent: each is spent once checked. */
  resetSignal: number
}

/**
 * Cloudflare Turnstile, shown only if Cloudflare needs the player to do something; otherwise it hands
 * over a token on its own. Used where the spec asks for it: player and group creation.
 */
export default function TurnstileWidget({ turnstile, onToken, onFailed, resetSignal }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const widget = useRef<{ api: TurnstileApi; id: string } | null>(null)
  // The latest callbacks, so the widget rendered once keeps calling the current ones.
  const callbacks = useRef({ onToken, onFailed })
  useEffect(() => {
    callbacks.current = { onToken, onFailed }
  })

  useEffect(() => {
    const { siteKey, load } = turnstile
    if (!siteKey) {
      callbacks.current.onFailed()
      return
    }
    let cancelled = false
    load().then(
      api => {
        if (cancelled || !container.current) return
        const id = api.render(container.current, {
          sitekey: siteKey,
          appearance: 'interaction-only',
          size: 'flexible',
          callback: token => callbacks.current.onToken(token),
          'expired-callback': () => callbacks.current.onToken(null),
          'error-callback': () => {
            callbacks.current.onToken(null)
            callbacks.current.onFailed()
          },
        })
        if (id) widget.current = { api, id }
      },
      () => {
        if (!cancelled) callbacks.current.onFailed()
      },
    )
    return () => {
      cancelled = true
      if (widget.current) widget.current.api.remove(widget.current.id)
      widget.current = null
    }
  }, [turnstile])

  useEffect(() => {
    if (resetSignal === 0 || !widget.current) return
    callbacks.current.onToken(null)
    widget.current.api.reset(widget.current.id)
  }, [resetSignal])

  return <div ref={container} />
}
