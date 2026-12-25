/**
 * The authorisation matrix: every API endpoint against every kind of caller, with the status each
 * must get. `matrix` below is the only place rows are declared. authMatrix.test.ts runs every row as
 * every caller against the Worker; authMatrixCoverage.test.ts fails if a route the Worker registers
 * has no row, or a row names a route that does not exist.
 *
 * Test support only: the Worker does not import this module, so none of it is deployed.
 */
import {
  createGroup,
  createNight,
  createSuggestion,
  join,
  newPlayer,
  register,
  send,
  type GroupFixture,
} from './groupFixtures.ts'
import { PASSING_TOKEN, type TestWorker } from './testWorker.ts'

/** The callers the spec names. Every row gives a status for each, so a new kind breaks every row. */
export const CALLERS = ['anonymous', 'nonMember', 'member', 'organiser', 'admin', 'removedMember'] as const
export type CallerKind = (typeof CALLERS)[number]

/** Methods a row can name. `ALL` is left out on purpose: an all-methods route cannot have a row. */
export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type MatrixRow = {
  method: Method
  /** The path exactly as registered with Hono, parameters included, such as `/groups/:groupId`. */
  path: string
  /** What the request does, when one route has several rows because who may call it depends on the body. */
  variant?: string
  /**
   * `public`: open to every caller, so every caller expects the same status. `members`: for members
   * of the group in the path, so a non-member gets 404, never 403. `self`: for the player in the path
   * acting on themself, so an anonymous caller gets 401; every identified caller fills the path with
   * its own player ID. `player`: for any registered player, so an anonymous caller gets 401.
   */
  access: 'public' | 'members' | 'self' | 'player'
  expect: Record<CallerKind, number>
  /**
   * What the row sends besides the caller's identity: a JSON body, and headers that replace the
   * caller's. Made afresh for each case, so a row that creates something never collides with itself.
   */
  request?: (identity: CallerIdentity) => { headers?: Record<string, string>; body?: unknown }
  /** What must be true of the night in the path first, done before the request as someone else. */
  before?: (context: CallerContext, identity: CallerIdentity) => Promise<void>
}

/** The same status for every caller, for a public row. */
export function everyone(status: number): Record<CallerKind, number> {
  return Object.fromEntries(CALLERS.map(caller => [caller, status])) as Record<CallerKind, number>
}

export const matrix: readonly MatrixRow[] = [
  { method: 'GET', path: '/health', access: 'public', expect: everyone(200) },
  {
    // Anyone may register: the request names a new identity in its headers, whoever sends it, and
    // carries a Turnstile token that passes.
    method: 'POST',
    path: '/players',
    access: 'public',
    expect: everyone(201),
    request: () => ({
      headers: { ...newPlayer().headers, 'X-Turnstile-Token': PASSING_TOKEN },
      body: { displayName: 'Matrix Player' },
    }),
  },
  {
    method: 'PATCH',
    path: '/players/:playerId',
    access: 'self',
    expect: { ...everyone(200), anonymous: 401 },
    request: () => ({ body: { displayName: 'Renamed Player' } }),
  },
  {
    method: 'GET',
    path: '/groups',
    access: 'player',
    expect: { ...everyone(200), anonymous: 401 },
  },
  {
    // Any player with an unused creation code, and a Turnstile token that passes.
    method: 'POST',
    path: '/groups',
    access: 'player',
    expect: { ...everyone(201), anonymous: 401 },
    request: identity => ({
      headers: { 'X-Turnstile-Token': PASSING_TOKEN },
      body: { id: crypto.randomUUID(), name: 'Matrix Group', creationCode: identity.params.creationCode },
    }),
  },
  {
    // Anyone holding the group's current code sees its name and members, identity or not: S1 checks
    // a new player's name against them before they register.
    method: 'POST',
    path: '/groups/invite',
    access: 'public',
    expect: everyone(200),
    request: inviteBody,
  },
  {
    // Any player holding the current code joins; a member stays one; a removed member rejoins.
    method: 'POST',
    path: '/groups/join',
    access: 'player',
    expect: { ...everyone(200), anonymous: 401 },
    request: inviteBody,
  },
  {
    method: 'GET',
    path: '/groups/:groupId',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, removedMember: 404 },
  },
  {
    // Admins only: a member sees the group exists, so is told 403 rather than 404.
    method: 'PATCH',
    path: '/groups/:groupId',
    access: 'members',
    expect: { anonymous: 401, nonMember: 404, member: 403, organiser: 403, admin: 200, removedMember: 404 },
    request: () => ({ body: { rotateCode: true } }),
  },
  {
    method: 'POST',
    path: '/groups/:groupId/leave',
    access: 'members',
    expect: { ...everyone(204), anonymous: 401, nonMember: 404, removedMember: 404 },
  },
  {
    // The nights of the caller's own groups, so a player in none gets an empty list, not a 404.
    method: 'GET',
    path: '/nights',
    access: 'player',
    expect: { ...everyone(200), anonymous: 401 },
  },
  {
    // Any member organises a night (FR-GN-1).
    method: 'POST',
    path: '/groups/:groupId/nights',
    variant: 'set a date',
    access: 'members',
    expect: { ...everyone(201), anonymous: 401, nonMember: 404, removedMember: 404 },
    request: () => ({
      body: { id: crypto.randomUUID(), startsAt: tomorrow(), timeZone: 'Europe/London', location: 'The Dice Box' },
    }),
  },
  {
    // Any member organises one finding a date too (FR-DP-1), and may let members offer to host (FR-DP-10).
    method: 'POST',
    path: '/groups/:groupId/nights',
    variant: 'find a date',
    access: 'members',
    expect: { ...everyone(201), anonymous: 401, nonMember: 404, removedMember: 404 },
    request: () => ({
      body: {
        id: crypto.randomUUID(),
        timeZone: 'Europe/London',
        hosting: true,
        dateOptions: [
          { id: crypto.randomUUID(), startsAt: tomorrow() },
          { id: crypto.randomUUID(), startsAt: inDays(2) },
        ],
      },
    }),
  },
  {
    method: 'GET',
    path: '/groups/:groupId/locations',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, removedMember: 404 },
  },
  {
    method: 'GET',
    path: '/nights/:nightId',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, removedMember: 404 },
  },
  {
    // The night's organiser and group admins (FR-GN-4); another member can see it, so is told 403.
    method: 'PATCH',
    path: '/nights/:nightId',
    variant: 'edit',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, member: 403, removedMember: 404 },
    request: () => ({ body: { startsAt: tomorrow(), location: "Jim's" } }),
  },
  {
    // Whoever manages the night locks it, and unlocks it (FR-TP-1).
    method: 'PATCH',
    path: '/nights/:nightId',
    variant: 'lock',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, member: 403, removedMember: 404 },
    request: () => ({ body: { locked: true } }),
  },
  {
    method: 'PATCH',
    path: '/nights/:nightId',
    variant: 'unlock',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, member: 403, removedMember: 404 },
    before: lockWithReplies,
    request: () => ({ body: { locked: false } }),
  },
  {
    // Cancelling a night still finding a date is as for any night (FR-DP-7).
    method: 'PATCH',
    path: '/nights/:nightId',
    variant: 'cancel while finding a date',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, member: 403, removedMember: 404 },
    before: findADate,
    request: () => ({ body: { cancel: true } }),
  },
  {
    // The organiser and group admins move a night finding a date to another time zone (FR-DP-5).
    method: 'PATCH',
    path: '/nights/:nightId',
    variant: 'move the time zone of a night finding a date',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, member: 403, removedMember: 404 },
    before: findADate,
    request: () => ({ body: { timeZone: 'America/New_York' } }),
  },
  {
    // The night's organiser and group admins change its options (FR-DP-5).
    method: 'PUT',
    path: '/nights/:nightId/date-options',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, member: 403, removedMember: 404 },
    before: findADate,
    request: ({ params }) => ({
      body: { options: [{ id: params.optionId, startsAt: params.optionStartsAt }, { id: crypto.randomUUID(), startsAt: inDays(5) }] },
    }),
  },
  {
    // Every member answers for themself (FR-DP-2).
    method: 'PUT',
    path: '/nights/:nightId/my-date-answers',
    variant: 'answer',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, removedMember: 404 },
    before: findADate,
    request: ({ params }) => ({ body: { answers: [{ optionId: params.optionId, answer: 'yes' }], best: params.optionId } }),
  },
  {
    // Every member may offer to host a date while the poll takes I can host (FR-DP-10). Who sees the
    // hosts' names is pinned in datePolls.test.ts: only the organiser and group admins.
    method: 'PUT',
    path: '/nights/:nightId/my-date-answers',
    variant: 'I can host',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, removedMember: 404 },
    before: findADateWithHosting,
    request: ({ params }) => ({
      body: { answers: [{ optionId: params.optionId, answer: 'yes', canHost: true }], best: null },
    }),
  },
  {
    // The night's organiser and group admins turn I can host on and off (FR-DP-10).
    method: 'PATCH',
    path: '/nights/:nightId',
    variant: 'I can host while finding a date',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, member: 403, removedMember: 404 },
    before: findADate,
    request: () => ({ body: { hosting: true } }),
  },
  {
    // The night's organiser and group admins pick the date (FR-DP-6).
    method: 'POST',
    path: '/nights/:nightId/pick-date',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, member: 403, removedMember: 404 },
    before: findADate,
    request: ({ params }) => ({ body: { optionId: params.optionId } }),
  },
  {
    // Deleting is for group admins only: an organiser can cancel their night but not delete it.
    method: 'DELETE',
    path: '/nights/:nightId',
    access: 'members',
    expect: { anonymous: 401, nonMember: 404, member: 403, organiser: 403, admin: 204, removedMember: 404 },
  },
  {
    // Any member who has said Yes suggests a game (FR-GS-1); sayYes makes each caller one, and
    // suggestions.test.ts has a Maybe, a No and an unanswered member refused.
    method: 'POST',
    path: '/nights/:nightId/suggestions',
    access: 'members',
    expect: { ...everyone(201), anonymous: 401, nonMember: 404, removedMember: 404 },
    before: sayYes,
    request: () => ({ body: { id: crypto.randomUUID(), name: 'Wingspan', preferredPlayers: 4 } }),
  },
  {
    method: 'GET',
    path: '/groups/:groupId/games',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, removedMember: 404 },
  },
  {
    // Only the suggester edits (FR-GS-4). Someone else suggested the game in the path, so every member
    // is refused, the night's organiser and admins too; suggestions.test.ts has the suggester succeed.
    method: 'PATCH',
    path: '/suggestions/:suggestionId',
    variant: 'edit',
    access: 'members',
    expect: { ...everyone(403), anonymous: 401, nonMember: 404, removedMember: 404 },
    request: () => ({ body: { name: 'Wingspan', preferredPlayers: 4 } }),
  },
  {
    // A group admin withdraws any game; the night's organiser, with no role in the group, cannot.
    method: 'PATCH',
    path: '/suggestions/:suggestionId',
    variant: 'withdraw',
    access: 'members',
    expect: { anonymous: 401, nonMember: 404, member: 403, organiser: 403, admin: 200, removedMember: 404 },
    request: () => ({ body: { withdraw: true } }),
  },
  {
    method: 'GET',
    path: '/nights/:nightId/my-response',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, removedMember: 404 },
  },
  {
    method: 'PUT',
    path: '/nights/:nightId/my-response',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, removedMember: 404 },
    request: ({ params }) => ({
      body: { attendance: 'yes', ranking: [{ gameId: params.suggestionId, rank: 1, canTeach: false }] },
    }),
  },
  {
    // Everyone's rankings are for the night's organiser and group admins (FR-RP-6, NFR-5); another member
    // can see the night, so is told 403.
    method: 'GET',
    path: '/nights/:nightId/responses',
    access: 'members',
    expect: { anonymous: 401, nonMember: 404, member: 403, organiser: 200, admin: 200, removedMember: 404 },
  },
  {
    // Every member sees the published plan (FR-TP-7); before there is one, the answer is null.
    method: 'GET',
    path: '/nights/:nightId/plan',
    access: 'members',
    expect: { ...everyone(200), anonymous: 401, nonMember: 404, removedMember: 404 },
  },
  {
    // The plan being made is for the night's organiser and group admins: another member is told 403, which
    // says nothing about whether there is one.
    method: 'GET',
    path: '/nights/:nightId/plans',
    access: 'members',
    expect: { anonymous: 401, nonMember: 404, member: 403, organiser: 200, admin: 200, removedMember: 404 },
  },
  {
    method: 'POST',
    path: '/nights/:nightId/plans',
    variant: 'draft',
    access: 'members',
    expect: { anonymous: 401, nonMember: 404, member: 403, organiser: 201, admin: 201, removedMember: 404 },
    before: lockWithReplies,
    request: planBody(false),
  },
  {
    method: 'POST',
    path: '/nights/:nightId/plans',
    variant: 'publish',
    access: 'members',
    expect: { anonymous: 401, nonMember: 404, member: 403, organiser: 201, admin: 201, removedMember: 404 },
    before: lockWithReplies,
    request: planBody(true),
  },
]

const inDays = (days: number) => new Date(Date.now() + days * 24 * 3_600_000).toISOString()
const tomorrow = () => inDays(1)

/**
 * Turns the night in the path into one finding a date, keeping its location, with two options:
 * `optionId`, starting at `optionStartsAt`, and another.
 */
async function findADate({ harness }: CallerContext, { params }: CallerIdentity): Promise<void> {
  const { DB } = await harness.getWorker<Env>().getEnv()
  params.optionId = crypto.randomUUID()
  params.optionStartsAt = inDays(3)
  const at = new Date().toISOString()
  await DB.batch([
    DB.prepare("UPDATE nights SET status = 'finding_date', starts_at_utc = NULL WHERE id = ?").bind(params.nightId!),
    DB.prepare('INSERT INTO date_options (id, night_id, starts_at_utc, created_at) VALUES (?, ?, ?, ?), (?, ?, ?, ?)').bind(
      params.optionId,
      params.nightId!,
      params.optionStartsAt,
      at,
      crypto.randomUUID(),
      params.nightId!,
      inDays(4),
      at,
    ),
  ])
}

/** As `findADate`, with the poll taking I can host (FR-DP-10). */
async function findADateWithHosting(context: CallerContext, identity: CallerIdentity): Promise<void> {
  await findADate(context, identity)
  const { DB } = await context.harness.getWorker<Env>().getEnv()
  await DB.prepare('UPDATE nights SET hosting = 1 WHERE id = ?').bind(identity.params.nightId!).run()
}

/** The caller says Yes to the night in the path. A caller who is no member is refused, and no matter. */
async function sayYes({ fetch }: CallerContext, { headers, params }: CallerIdentity): Promise<void> {
  await fetch(`/nights/${params.nightId}/my-response`, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ attendance: 'yes', ranking: [] }),
  })
}

/** Three new members say Yes to the night in the path, enough for its game, and then it is locked. */
async function lockWithReplies({ fetch, harness }: CallerContext, { params }: CallerIdentity): Promise<void> {
  const { DB } = await harness.getWorker<Env>().getEnv()
  for (const key of ['seat1', 'seat2', 'seat3']) {
    const player = await register(fetch, 'Matrix Guest')
    await join(fetch, player, params.groupId!, params.joinCode!)
    await expectOk(
      send(fetch, 'PUT', `/nights/${params.nightId}/my-response`, player, { attendance: 'yes', ranking: [] }),
      'respond',
    )
    params[key] = player.id
  }
  await DB.prepare("UPDATE nights SET status = 'locked' WHERE id = ?").bind(params.nightId!).run()
}

/** The three players `lockWithReplies` brought, at the night's one game. */
function planBody(publish: boolean) {
  return ({ params }: CallerIdentity) => ({
    body: {
      id: crypto.randomUUID(),
      tables: [{ gameId: params.suggestionId, playerIds: [params.seat1, params.seat2, params.seat3] }],
      publish,
    },
  })
}

function inviteBody(identity: CallerIdentity) {
  return { body: { groupId: identity.params.groupId, code: identity.params.joinCode } }
}

/**
 * What a caller sends: its identity headers, and the values it fills a row's path parameters and
 * body with. Every caller has a group: `groupId`, its current `joinCode`, an upcoming night of it,
 * `nightId`, and a game its admin suggested for that night, `suggestionId`; and an unused
 * `creationCode` of its own.
 */
export type CallerIdentity = { headers: Record<string, string>; params: Record<string, string> }

/** What a caller's setup can use to make its fixtures: the Worker, and a new creation code. */
export type CallerContext = Pick<TestWorker, 'fetch' | 'harness'> & { issueCreationCode: () => Promise<string> }

export type CallerSetup = (context: CallerContext) => Promise<CallerIdentity>

/**
 * A group made by its own admin, and the caller in their relation to it: `relate` registers the
 * caller and does whatever makes them that kind of caller. The caller fills `:playerId` with their
 * own ID, `:groupId` with the group's, `:nightId` with a night of the group and `:suggestionId` with a
 * game on it that the group's admin suggested. That admin made the night too, unless `relate` says the
 * caller did.
 */
function inGroup(
  relate: (
    context: CallerContext,
    group: GroupFixture,
  ) => Promise<{ headers: Record<string, string>; id: string; nightId?: string }>,
): CallerSetup {
  return async context => {
    const group = await createGroup(context)
    const caller = await relate(context, group)
    const nightId = caller.nightId ?? (await createNight(context.fetch, group.admin, group.groupId))
    return {
      headers: caller.headers,
      params: {
        playerId: caller.id,
        groupId: group.groupId,
        joinCode: group.joinCode,
        nightId,
        suggestionId: await createSuggestion(context.fetch, group.admin, nightId),
        creationCode: await context.issueCreationCode(),
      },
    }
  }
}

async function member(context: CallerContext, group: GroupFixture) {
  const player = await register(context.fetch, 'Matrix Caller')
  await join(context.fetch, player, group.groupId, group.joinCode)
  return player
}

async function expectOk(response: Promise<{ status: number }>, what: string): Promise<void> {
  const { status } = await response
  if (status !== 200) throw new Error(`${what} for a matrix caller gave ${status}`)
}

/** How each kind of caller is set up, afresh for every case the matrix runs. */
export const callerSetups: Record<CallerKind, CallerSetup> = {
  // No identity, and a player ID no one has registered for any `:playerId` in the path.
  anonymous: inGroup(async () => ({ headers: {}, id: newPlayer().id })),
  // Registered, but in no group: the group in the path is someone else's.
  nonMember: inGroup(context => register(context.fetch, 'Matrix Caller')),
  member: inGroup(member),
  // A plain member who made the night in the path: organiser of that night, with no role in the group.
  organiser: inGroup(async (context, group) => {
    const player = await member(context, group)
    return { ...player, nightId: await createNight(context.fetch, player, group.groupId) }
  }),
  // Made admin by the group's creator, who stays admin too.
  admin: inGroup(async (context, group) => {
    const player = await member(context, group)
    await expectOk(send(context.fetch, 'PATCH', `/groups/${group.groupId}`, group.admin, { makeAdmin: player.id }), 'make admin')
    return player
  }),
  // Joined, then removed by the admin. The code has not been rotated since, so the old link still
  // lets them back in (removal is not a ban, FR-GR-4).
  removedMember: inGroup(async (context, group) => {
    const player = await member(context, group)
    await expectOk(
      send(context.fetch, 'PATCH', `/groups/${group.groupId}`, group.admin, { removeMember: player.id }),
      'remove member',
    )
    return player
  }),
}

/** A route as `inspectRoutes` from `hono/dev` reports it. */
export type InspectedRoute = { method: string; path: string; isMiddleware: boolean }

const key = (method: string, path: string): string => `${method} ${path}`

/**
 * Compares the routes the Worker registers with the matrix. `missing` names each route with no row;
 * `unknown` each row with no route. Only middleware registered with `use` (method `ALL`) is skipped:
 * anything registered for a method counts, even if its handler takes `next`, so an endpoint cannot
 * slip past by looking like middleware.
 */
export function routeCoverage(
  routes: readonly InspectedRoute[],
  rows: readonly MatrixRow[],
): { missing: string[]; unknown: string[] } {
  const endpoints = new Set(
    routes.filter(route => !(route.method === 'ALL' && route.isMiddleware)).map(route => key(route.method, route.path)),
  )
  const declared = new Set(rows.map(row => key(row.method, row.path)))
  return {
    missing: [...endpoints].filter(endpoint => !declared.has(endpoint)),
    unknown: [...declared].filter(row => !endpoints.has(row)),
  }
}

/** Rows that contradict the rules every row keeps, each as a sentence naming the row. */
export function matrixProblems(rows: readonly MatrixRow[]): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  const variantRoutes = new Set(rows.filter(row => row.variant).map(row => key(row.method, row.path)))
  for (const row of rows) {
    const route = key(row.method, row.path)
    const name = row.variant ? `${route} (${row.variant})` : route
    if (seen.has(name)) problems.push(`${name} has more than one row`)
    if (!row.variant && variantRoutes.has(route)) problems.push(`${route} has rows with and without a variant`)
    seen.add(name)
    if (row.access === 'public' && new Set(Object.values(row.expect)).size > 1) {
      problems.push(`${name} is public but expects different statuses by caller`)
    }
    if (row.access === 'members' && row.expect.nonMember !== 404) {
      problems.push(`${name} is members-only but gives a non-member ${row.expect.nonMember}, not 404`)
    }
    if (row.access === 'self' && row.expect.anonymous !== 401) {
      problems.push(`${name} is for the player themself but gives anonymous ${row.expect.anonymous}, not 401`)
    }
    if (row.access === 'player' && row.expect.anonymous !== 401) {
      problems.push(`${name} is for players but gives anonymous ${row.expect.anonymous}, not 401`)
    }
  }
  return problems
}

/** A row's path with each `:name` parameter (and any `{pattern}` after it) replaced from `params`. */
export function fillPath(path: string, params: Record<string, string>): string {
  return path.replace(/:(\w+)(\{[^}]*\})?\??/g, (_match, name: string) => {
    const value = params[name]
    if (value === undefined) throw new Error(`no value for :${name} in ${path}`)
    return encodeURIComponent(value)
  })
}
