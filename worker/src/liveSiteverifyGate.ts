import { SITEVERIFY_URL, type Fetcher } from './turnstile.ts'

/**
 * Decides whether the tests against the real Siteverify run. They are optional: when Cloudflare
 * cannot be reached, or answers with a server error, they are skipped (and flagged) rather than
 * failing the gate, so a Cloudflare outage never blocks a merge. When Siteverify does answer, the
 * tests run and a wrong answer fails them. `TURNSTILE_LIVE=skip` skips them on purpose, for working
 * offline. Test support only: the Worker never imports this.
 */
export type LiveSiteverifyGate = { run: true } | { run: false; reason: string }

type Env = Record<string, string | undefined>

const PROBE_TIMEOUT_MS = 5_000

export async function liveSiteverifyGate(env: Env, fetcher: Fetcher = fetch): Promise<LiveSiteverifyGate> {
  if (env.TURNSTILE_LIVE === 'skip') return { run: false, reason: 'TURNSTILE_LIVE=skip' }
  let response: Response
  try {
    response = await fetcher(SITEVERIFY_URL, { method: 'POST', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return { run: false, reason: `challenges.cloudflare.com could not be reached (${detail})` }
  }
  if (response.status >= 500) return { run: false, reason: `Siteverify answered HTTP ${response.status}` }
  return { run: true }
}

/** The lines that flag a skip: always in the test output, and as an annotation on the run in CI. */
export function skipNotice(reason: string, env: Env): string[] {
  const lines = [`Live Siteverify tests SKIPPED: ${reason}`]
  if (env.GITHUB_ACTIONS === 'true') lines.push(`::warning title=Live Siteverify tests skipped::${reason}`)
  return lines
}
