/**
 * Players and groups for the Worker tests and the authorisation matrix, made through the API the way
 * the app makes them. Creation codes are the one thing written straight into D1, as the owner's
 * script does (scripts/creation-code.mjs).
 *
 * Test support only: the Worker does not import this module, so none of it is deployed.
 */
import { CODE_ALPHABET, GROUP_LIMITS } from '@gameseater/core'
import { hashSecret } from './identity.ts'
import { PASSING_TOKEN, type TestWorker } from './testWorker.ts'

export type Player = { id: string; secret: string; headers: Record<string, string> }

/** A player ID and 128-bit device secret, made the way the app makes them, with their headers. */
export function newPlayer(): Player {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const id = crypto.randomUUID()
  const secret = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return { id, secret, headers: { 'X-Player-Id': id, 'X-Player-Secret': secret } }
}

/** A random code in the format creation and join codes share. */
export function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(GROUP_LIMITS.codeLength))
  return Array.from(bytes, byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('')
}

export async function register(fetch: TestWorker['fetch'], displayName = 'Test Player'): Promise<Player> {
  const player = newPlayer()
  const response = await fetch('/players', {
    method: 'POST',
    headers: { ...player.headers, 'Content-Type': 'application/json', 'X-Turnstile-Token': PASSING_TOKEN },
    body: JSON.stringify({ displayName }),
  })
  if (response.status !== 201) throw new Error(`registering a test player gave ${response.status}`)
  return player
}

/** Stores the hash of a new creation code, as the owner's script does, and returns the code. */
export async function issueCreationCode(harness: TestWorker['harness']): Promise<string> {
  const code = randomCode()
  const { DB } = await harness.getWorker<Env>().getEnv()
  await DB.prepare('INSERT INTO creation_codes (code_hash, created_at) VALUES (?, ?)')
    .bind(await hashSecret(code), new Date().toISOString())
    .run()
  return code
}

/** Sends JSON as `player` (or as no one), from a fresh IP unless the headers name one. */
export function send(
  fetch: TestWorker['fetch'],
  method: string,
  path: string,
  player: Player | undefined,
  body?: unknown,
  headers: Record<string, string> = {},
): ReturnType<TestWorker['fetch']> {
  return fetch(path, {
    method,
    headers: {
      ...player?.headers,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

export type GroupFixture = { groupId: string; joinCode: string; admin: Player }

/** A new group made with a fresh creation code by a newly registered admin. */
export async function createGroup(
  worker: Pick<TestWorker, 'fetch' | 'harness'>,
  name = 'Thursday Games',
): Promise<GroupFixture> {
  const admin = await register(worker.fetch, 'Group Admin')
  const groupId = crypto.randomUUID()
  const response = await send(
    worker.fetch,
    'POST',
    '/groups',
    admin,
    { id: groupId, name, creationCode: await issueCreationCode(worker.harness) },
    { 'X-Turnstile-Token': PASSING_TOKEN },
  )
  if (response.status !== 201) throw new Error(`creating a test group gave ${response.status}`)
  const { joinCode } = (await response.json()) as { joinCode: string }
  return { groupId, joinCode, admin }
}

/** A night in the group two days from now, organised by `organiser`, a member; answers its ID. */
export async function createNight(
  fetch: TestWorker['fetch'],
  organiser: Player,
  groupId: string,
  overrides: { startsAt?: string; location?: string } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  const response = await send(fetch, 'POST', `/groups/${groupId}/nights`, organiser, {
    id,
    startsAt: new Date(Date.now() + 48 * 3_600_000).toISOString(),
    timeZone: 'Europe/London',
    location: 'The Dice Box',
    ...overrides,
  })
  if (response.status !== 201) throw new Error(`creating a test night gave ${response.status}`)
  return id
}

/**
 * A game on the night for 4 players, suggested by `suggester`, a member; answers its ID. Only a Yes may
 * suggest (FR-GS-1), so a suggester who has not said Yes is made one first, keeping their ranking.
 */
export async function createSuggestion(
  fetch: TestWorker['fetch'],
  suggester: Player,
  nightId: string,
  name = 'Catan',
): Promise<string> {
  const mine = await send(fetch, 'GET', `/nights/${nightId}/my-response`, suggester)
  const { attendance, ranking } = (await mine.json()) as { attendance: string | null; ranking: unknown[] }
  if (attendance !== 'yes') {
    const said = await send(fetch, 'PUT', `/nights/${nightId}/my-response`, suggester, { attendance: 'yes', ranking })
    if (said.status !== 200) throw new Error(`saying Yes for a test suggester gave ${said.status}`)
  }
  const id = crypto.randomUUID()
  const response = await send(fetch, 'POST', `/nights/${nightId}/suggestions`, suggester, { id, name, preferredPlayers: 4 })
  if (response.status !== 201) throw new Error(`creating a test suggestion gave ${response.status}`)
  return id
}

/** Joins `player` to the group with `code`, failing the test if the join is refused. */
export async function join(fetch: TestWorker['fetch'], player: Player, groupId: string, code: string): Promise<void> {
  const response = await send(fetch, 'POST', '/groups/join', player, { groupId, code })
  if (response.status !== 200) throw new Error(`joining a test group gave ${response.status}`)
}
