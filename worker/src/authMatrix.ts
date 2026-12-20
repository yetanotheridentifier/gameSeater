/**
 * The authorisation matrix: every API endpoint against every kind of caller, with the status each
 * must get. `matrix` below is the only place rows are declared. authMatrix.test.ts runs every row as
 * every caller against the Worker; authMatrixCoverage.test.ts fails if a route the Worker registers
 * has no row, or a row names a route that does not exist.
 *
 * Test support only: the Worker does not import this module, so none of it is deployed.
 */
import type { TestHarness } from 'wrangler'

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
   * of the group in the path, so a non-member gets 404, never 403.
   */
  access: 'public' | 'members'
  expect: Record<CallerKind, number>
}

/** The same status for every caller, for a public row. */
export function everyone(status: number): Record<CallerKind, number> {
  return Object.fromEntries(CALLERS.map(caller => [caller, status])) as Record<CallerKind, number>
}

export const matrix: readonly MatrixRow[] = [{ method: 'GET', path: '/health', access: 'public', expect: everyone(200) }]

/** What a caller sends: its identity headers, and the values it fills a row's path parameters with. */
export type CallerIdentity = { headers: Record<string, string>; params: Record<string, string> }

/** What a caller's setup can use to make its fixtures, such as registering a player or a group. */
export type CallerContext = { fetch: TestHarness['fetch'] }

export type CallerSetup = (context: CallerContext) => Promise<CallerIdentity>

/**
 * An identity the server has never issued: a well-formed player ID and secret. It stands in for every
 * identified caller until players, groups and roles exist, which is enough for public rows, where the
 * caller's identity must make no difference. Each identified caller's setup is replaced by a real
 * fixture (a registered player with the right relation to a group) as those endpoints arrive.
 */
async function unknownPlayer(): Promise<CallerIdentity> {
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0'))
  return { headers: { 'X-Player-Id': crypto.randomUUID(), 'X-Player-Secret': secret.join('') }, params: {} }
}

/** How each kind of caller is set up, afresh for every case the matrix runs. */
export const callerSetups: Record<CallerKind, CallerSetup> = {
  anonymous: async () => ({ headers: {}, params: {} }),
  nonMember: unknownPlayer,
  member: unknownPlayer,
  organiser: unknownPlayer,
  admin: unknownPlayer,
  removedMember: unknownPlayer,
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
