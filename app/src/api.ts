/**
 * The client's calls to the API Worker. Every call names the player in the `X-Player-Id` and
 * `X-Player-Secret` headers: the secret never goes in a URL, a body or a cookie (api.test.ts).
 */
import { playerViewSchema, type PlayerView } from '@gameseater/core'

/** The deployed Workers (docs/operations.md). Not secret: the CSP's connect-src names both. */
export const PRODUCTION_API_URL = 'https://gameseater-api.dmgctrl.workers.dev'
export const PREVIEW_API_URL = 'https://gameseater-api-preview.dmgctrl.workers.dev'
/** `npm run dev`'s Worker. */
export const LOCAL_API_URL = 'http://localhost:8787'

type ApiEnv = { PROD: boolean; VITE_API_URL?: string | undefined }

/**
 * `VITE_API_URL` when the build sets it (pull request previews set the preview Worker); otherwise
 * the production Worker in a production build, and the local Worker in development and tests.
 */
export function apiBaseUrl(env: ApiEnv): string {
  if (env.VITE_API_URL) return env.VITE_API_URL.replace(/\/+$/, '')
  return env.PROD ? PRODUCTION_API_URL : LOCAL_API_URL
}

export type Credentials = { id: string; secret: string }

/** The Worker answered with an error status, or with something that is not what was asked for. */
export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`API answered ${status}`)
    this.name = 'ApiError'
  }
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>

export function createApi(baseUrl: string, fetcher: Fetcher = (url, init) => fetch(url, init)) {
  async function send(method: string, path: string, credentials: Credentials, body: unknown): Promise<Response> {
    const response = await fetcher(`${baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Id': credentials.id,
        'X-Player-Secret': credentials.secret,
      },
      body: JSON.stringify(body),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    })
    if (!response.ok) throw new ApiError(response.status)
    return response
  }

  async function player(response: Response): Promise<PlayerView> {
    const parsed = playerViewSchema.safeParse(await response.json().catch(() => undefined))
    if (!parsed.success) throw new ApiError(response.status)
    return parsed.data
  }

  const playerPath = (credentials: Credentials) => `/players/${encodeURIComponent(credentials.id)}`

  return {
    /** Registers the identity under `displayName`. Safe to repeat with the same identity. */
    registerPlayer: async (credentials: Credentials, displayName: string) =>
      player(await send('POST', '/players', credentials, { displayName })),
    renamePlayer: async (credentials: Credentials, displayName: string) =>
      player(await send('PATCH', playerPath(credentials), credentials, { displayName })),
    deletePlayer: async (credentials: Credentials): Promise<void> => {
      await send('PATCH', playerPath(credentials), credentials, { delete: true })
    },
  }
}

export type Api = ReturnType<typeof createApi>

export const api: Api = createApi(apiBaseUrl(import.meta.env))
