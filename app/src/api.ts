/**
 * The client's calls to the API Worker. Every call names the player in the `X-Player-Id` and
 * `X-Player-Secret` headers: the secret never goes in a URL, a body or a cookie (api.test.ts).
 */
import {
  gameNameListSchema,
  groupDetailSchema,
  groupListSchema,
  groupWithCodeSchema,
  invitePreviewSchema,
  locationListSchema,
  myResponseSchema,
  nightDetailSchema,
  nightListSchema,
  nightResponsesSchema,
  planningSchema,
  playerViewSchema,
  publishedPlanSchema,
  type CreateGroupBody,
  type CreateNightBody,
  type CreateSuggestionBody,
  type GameDetails,
  type InviteBody,
  type NightList,
  type PickDateBody,
  type PlayerView,
  type ReplaceDateOptionsBody,
  type SaveDateAnswersBody,
  type SavePlanBody,
  type SaveResponseBody,
  type UpdateGroupBody,
} from '@gameseater/core'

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

/**
 * The Worker answered with an error status, or with something that is not what was asked for.
 * `code` is the Worker's `error` field when it sent one, such as `daily-limit` or `rate-limited`.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super(`API answered ${status}`)
    this.name = 'ApiError'
  }
}

/** Whether the Worker refused because D1's free daily limit is used up (until midnight UTC). */
export function isDailyLimit(error: unknown): boolean {
  return error instanceof ApiError && error.status === 503 && error.code === 'daily-limit'
}

/** The Worker's `error` code from a failed answer's JSON body, if it has one. */
async function errorCode(response: Response): Promise<string | undefined> {
  const body: unknown = await response.json().catch(() => undefined)
  if (typeof body !== 'object' || body === null) return undefined
  const code = (body as { error?: unknown }).error
  return typeof code === 'string' ? code : undefined
}

/**
 * The same calls as `api`, each of which also calls `onDailyLimit` when it fails on the daily limit,
 * so the app can show that state wherever the call was made. The call still fails as before.
 */
export function watchDailyLimit<T extends Record<string, (...args: never[]) => Promise<unknown>>>(
  api: T,
  onDailyLimit: () => void,
): T {
  const watched = Object.entries(api).map(([name, call]) => [
    name,
    async (...args: never[]) => {
      try {
        return await call(...args)
      } catch (error) {
        if (isDailyLimit(error)) onDailyLimit()
        throw error
      }
    },
  ])
  return Object.fromEntries(watched) as T
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>

export function createApi(baseUrl: string, fetcher: Fetcher = (url, init) => fetch(url, init)) {
  async function send(
    method: string,
    path: string,
    credentials: Credentials | null,
    body: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const response = await fetcher(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(credentials ? { 'X-Player-Id': credentials.id, 'X-Player-Secret': credentials.secret } : {}),
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    })
    if (!response.ok) throw new ApiError(response.status, await errorCode(response))
    return response
  }

  async function player(response: Response): Promise<PlayerView> {
    const parsed = playerViewSchema.safeParse(await response.json().catch(() => undefined))
    if (!parsed.success) throw new ApiError(response.status)
    return parsed.data
  }

  /** The answer's JSON, checked against a shared schema: anything else is an error. */
  async function parsed<T>(response: Response, schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }): Promise<T> {
    const result = schema.safeParse(await response.json().catch(() => undefined))
    if (!result.success) throw new ApiError(response.status)
    return result.data
  }

  const playerPath = (credentials: Credentials) => `/players/${encodeURIComponent(credentials.id)}`
  const groupPath = (groupId: string) => `/groups/${encodeURIComponent(groupId)}`
  const nightPath = (nightId: string) => `/nights/${encodeURIComponent(nightId)}`
  const suggestionPath = (suggestionId: string) => `/suggestions/${encodeURIComponent(suggestionId)}`
  const updateGroup = async (credentials: Credentials, groupId: string, change: UpdateGroupBody) =>
    parsed(await send('PATCH', groupPath(groupId), credentials, change), groupDetailSchema)

  return {
    /**
     * Registers the identity under `displayName`, with a Turnstile token from the widget (each token
     * is spent once checked). Safe to repeat with the same identity and a fresh token.
     */
    registerPlayer: async (credentials: Credentials, displayName: string, turnstileToken: string) =>
      player(await send('POST', '/players', credentials, { displayName }, { 'X-Turnstile-Token': turnstileToken })),
    renamePlayer: async (credentials: Credentials, displayName: string) =>
      player(await send('PATCH', playerPath(credentials), credentials, { displayName })),
    deletePlayer: async (credentials: Credentials): Promise<void> => {
      await send('PATCH', playerPath(credentials), credentials, { delete: true })
    },

    /** The player's groups (S12). */
    listGroups: async (credentials: Credentials) =>
      parsed(await send('GET', '/groups', credentials, undefined), groupListSchema),
    getGroup: async (credentials: Credentials, groupId: string) =>
      parsed(await send('GET', groupPath(groupId), credentials, undefined), groupDetailSchema),
    /** Creates a group with an owner-issued creation code (S14); answers its first join code. */
    createGroup: async (credentials: Credentials, group: CreateGroupBody, turnstileToken: string) =>
      parsed(
        await send('POST', '/groups', credentials, group, { 'X-Turnstile-Token': turnstileToken }),
        groupWithCodeSchema,
      ),
    /**
     * What an invite link shows (S4), with or without an identity: the code goes in the body, never
     * a URL. Fails with 404 for a wrong, old or unknown code.
     */
    previewInvite: async (invite: InviteBody) =>
      parsed(await send('POST', '/groups/invite', null, invite), invitePreviewSchema),
    joinGroup: async (credentials: Credentials, invite: InviteBody) =>
      parsed(await send('POST', '/groups/join', credentials, invite), groupDetailSchema),
    /** A new join code for the group: every older link stops working. Admins only. */
    rotateInvite: async (credentials: Credentials, groupId: string) =>
      parsed(await send('PATCH', groupPath(groupId), credentials, { rotateCode: true }), groupWithCodeSchema),
    removeMember: async (credentials: Credentials, groupId: string, playerId: string) =>
      updateGroup(credentials, groupId, { removeMember: playerId }),
    makeAdmin: async (credentials: Credentials, groupId: string, playerId: string) =>
      updateGroup(credentials, groupId, { makeAdmin: playerId }),
    leaveGroup: async (credentials: Credentials, groupId: string): Promise<void> => {
      await send('POST', `${groupPath(groupId)}/leave`, credentials, undefined)
    },

    /** The nights of all the player's groups (S5): upcoming, soonest first, or past, latest first. */
    listNights: async (credentials: Credentials, which: NightList) =>
      parsed(
        await send('GET', which === 'past' ? '/nights?to=now' : '/nights?from=now', credentials, undefined),
        nightListSchema,
      ),
    /** Fails with 404 for a night that is gone, or of a group the player is not in. */
    getNight: async (credentials: Credentials, nightId: string) =>
      parsed(await send('GET', nightPath(nightId), credentials, undefined), nightDetailSchema),
    createNight: async (credentials: Credentials, groupId: string, night: CreateNightBody) =>
      parsed(await send('POST', `${groupPath(groupId)}/nights`, credentials, night), nightDetailSchema),
    /**
     * A night finding a date takes only a location, or I can host on or off; a start is refused (409
     * `finding-date`), and I can host on a night with a date too (409 `not-finding-date`). A time zone
     * alone moves a night finding a date, keeping each date's time on the clock (409 `options-in-past` or
     * `options-collide` when it cannot).
     */
    editNight: async (
      credentials: Credentials,
      nightId: string,
      edit:
        | { startsAt: string; timeZone?: string; location: string }
        | { location: string }
        | { hosting: boolean }
        | { timeZone: string },
    ) => parsed(await send('PATCH', nightPath(nightId), credentials, edit), nightDetailSchema),
    /**
     * The date options a night finding a date is to have, whole (FR-DP-5): an option kept keeps its ID,
     * start and answers. Organiser and group admins only. Answers with the night.
     */
    replaceDateOptions: async (credentials: Credentials, nightId: string, options: ReplaceDateOptionsBody['options']) =>
      parsed(await send('PUT', `${nightPath(nightId)}/date-options`, credentials, { options }), nightDetailSchema),
    /** All of the player's answers to the dates, in place of the ones before (FR-DP-2). */
    saveDateAnswers: async (credentials: Credentials, nightId: string, answers: SaveDateAnswersBody) =>
      parsed(await send('PUT', `${nightPath(nightId)}/my-date-answers`, credentials, answers), nightDetailSchema),
    /** Picks the date (FR-DP-6), giving a location if the night has none. Answers with the open night. */
    pickDate: async (credentials: Credentials, nightId: string, pick: PickDateBody) =>
      parsed(await send('POST', `${nightPath(nightId)}/pick-date`, credentials, pick), nightDetailSchema),
    cancelNight: async (credentials: Credentials, nightId: string) =>
      parsed(await send('PATCH', nightPath(nightId), credentials, { cancel: true }), nightDetailSchema),
    /** Deletes the night for good. Group admins only. */
    deleteNight: async (credentials: Credentials, nightId: string): Promise<void> => {
      await send('DELETE', nightPath(nightId), credentials, undefined)
    },
    /**
     * Suggests a game for the night (FR-GS-1). Like the two below, answers with the whole night. Fails
     * with 409: `duplicate`, `cap-reached` or `night-closed`.
     */
    suggestGame: async (credentials: Credentials, nightId: string, game: CreateSuggestionBody) =>
      parsed(await send('POST', `${nightPath(nightId)}/suggestions`, credentials, game), nightDetailSchema),
    /** Suggester only (FR-GS-4); a group admin may withdraw too. */
    editGame: async (credentials: Credentials, suggestionId: string, game: GameDetails) =>
      parsed(await send('PATCH', suggestionPath(suggestionId), credentials, game), nightDetailSchema),
    withdrawGame: async (credentials: Credentials, suggestionId: string) =>
      parsed(await send('PATCH', suggestionPath(suggestionId), credentials, { withdraw: true }), nightDetailSchema),
    /** The player's own response to the night (S9), whether or not it can still change. */
    getMyResponse: async (credentials: Credentials, nightId: string) =>
      parsed(await send('GET', `${nightPath(nightId)}/my-response`, credentials, undefined), myResponseSchema),
    /**
     * Saves the whole response, in place of the one before (FR-RP-1 to 5), and answers with the night.
     * Fails with 409, saving nothing: `game-gone` when a ranked game is no longer on the night, or
     * `night-closed`.
     */
    saveMyResponse: async (credentials: Credentials, nightId: string, response: SaveResponseBody) =>
      parsed(await send('PUT', `${nightPath(nightId)}/my-response`, credentials, response), nightDetailSchema),
    /**
     * Locks responses for planning, or unlocks them, which discards the plan (FR-TP-1). This and the three
     * below are for the organiser and group admins only. Fails with 409 `night-closed` once the night is over.
     */
    lockNight: async (credentials: Credentials, nightId: string, locked: boolean) =>
      parsed(await send('PATCH', nightPath(nightId), credentials, { locked }), nightDetailSchema),
    /** Everyone who said Yes or Maybe, with their rankings (FR-RP-6). */
    getResponses: async (credentials: Credentials, nightId: string) =>
      parsed(await send('GET', `${nightPath(nightId)}/responses`, credentials, undefined), nightResponsesSchema),
    /** The plan as last saved, and who has not replied. */
    getPlanning: async (credentials: Credentials, nightId: string) =>
      parsed(await send('GET', `${nightPath(nightId)}/plans`, credentials, undefined), planningSchema),
    /**
     * Saves the whole plan, as a draft or published to the group (FR-TP-4). Safe to repeat with the same ID.
     * Fails with 409, saving nothing: `plan-outdated` when it seats someone no longer coming, `night-closed`
     * when the night is not locked or changed meanwhile, or `not-publishable`.
     */
    savePlan: async (credentials: Credentials, nightId: string, plan: SavePlanBody) =>
      parsed(await send('POST', `${nightPath(nightId)}/plans`, credentials, plan), planningSchema),
    /** The published plan, for every member (FR-TP-7), or null when there is none. */
    getPlan: async (credentials: Credentials, nightId: string) =>
      parsed(await send('GET', `${nightPath(nightId)}/plan`, credentials, undefined), publishedPlanSchema),
    /** The group's past locations that start with `typed` (FR-GN-2). */
    listLocations: async (credentials: Credentials, groupId: string, typed: string) =>
      parsed(
        await send('GET', `${groupPath(groupId)}/locations?q=${encodeURIComponent(typed)}`, credentials, undefined),
        locationListSchema,
      ),
    /** Names of games suggested on the group's nights that start with `typed`, accents aside. */
    listGameNames: async (credentials: Credentials, groupId: string, typed: string) =>
      parsed(
        await send('GET', `${groupPath(groupId)}/games?q=${encodeURIComponent(typed)}`, credentials, undefined),
        gameNameListSchema,
      ),
  }
}

export type Api = ReturnType<typeof createApi>

export const api: Api = createApi(apiBaseUrl(import.meta.env))
