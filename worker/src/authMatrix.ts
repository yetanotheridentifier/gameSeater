/**
 * The authorisation matrix: every API endpoint against every kind of caller, with the status each
 * must get. `matrix` below is the only place rows are declared. authMatrix.test.ts runs every row as
 * every caller against the Worker; authMatrixCoverage.test.ts fails if a route the Worker registers
 * has no row, or a row names a route that does not exist.
 *
 * Test support only: the Worker does not import this module, so none of it is deployed.
 */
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
  /**
   * `public`: open to every caller, so every caller expects the same status. `members`: for members
   * of the group in the path, so a non-member gets 404, never 403. `self`: for the player in the path
   * acting on themself, so an anonymous caller gets 401; every identified caller fills the path with
   * its own player ID.
   */
  access: 'public' | 'members' | 'self'
  expect: Record<CallerKind, number>
  /**
   * What the row sends besides the caller's identity: a JSON body, and headers that replace the
   * caller's. Made afresh for each case, so a row that creates something never collides with itself.
   */
  request?: (identity: CallerIdentity) => { headers?: Record<string, string>; body?: unknown }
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
      headers: { ...identityHeaders(newIdentity()), 'X-Turnstile-Token': PASSING_TOKEN },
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
]

/** What a caller sends: its identity headers, and the values it fills a row's path parameters with. */
export type CallerIdentity = { headers: Record<string, string>; params: Record<string, string> }

/** What a caller's setup can use to make its fixtures, such as registering a player or a group. */
export type CallerContext = { fetch: TestWorker['fetch'] }

export type CallerSetup = (context: CallerContext) => Promise<CallerIdentity>

/** A player ID and 128-bit device secret, made the way the app makes them. */
function newIdentity(): { id: string; secret: string } {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return { id: crypto.randomUUID(), secret: Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('') }
}

function identityHeaders({ id, secret }: { id: string; secret: string }): Record<string, string> {
  return { 'X-Player-Id': id, 'X-Player-Secret': secret }
}

/**
 * A newly registered player, who fills `:playerId` with their own ID. Until groups and roles exist,
 * every identified caller is one of these: a member, organiser, admin or removed member is also just
 * a registered player for now. Each setup gains its relation to a group as those endpoints arrive.
 */
async function registeredPlayer({ fetch }: CallerContext): Promise<CallerIdentity> {
  const identity = newIdentity()
  const headers = identityHeaders(identity)
  const response = await fetch('/players', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json', 'X-Turnstile-Token': PASSING_TOKEN },
    body: JSON.stringify({ displayName: 'Matrix Caller' }),
  })
  if (response.status !== 201) throw new Error(`registering a matrix caller gave ${response.status}`)
  return { headers, params: { playerId: identity.id } }
}

/** How each kind of caller is set up, afresh for every case the matrix runs. */
export const callerSetups: Record<CallerKind, CallerSetup> = {
  // No identity, and a player ID no one has registered for any `:playerId` in the path.
  anonymous: async () => ({ headers: {}, params: { playerId: crypto.randomUUID() } }),
  nonMember: registeredPlayer,
  member: registeredPlayer,
  organiser: registeredPlayer,
  admin: registeredPlayer,
  removedMember: registeredPlayer,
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
  for (const row of rows) {
    const name = key(row.method, row.path)
    if (seen.has(name)) problems.push(`${name} has more than one row`)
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
