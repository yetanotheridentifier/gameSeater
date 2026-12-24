import { arrangeSeats, type NightResponses, type PlanTable, type PublishedTable } from '@gameseater/core'
import type { Page, Request } from '@playwright/test'
import { APP_URL } from '../playwright.config.ts'

/**
 * A stand-in for the API Worker, for tests of the screens: it answers for one group and its nights, and
 * remembers what the page creates and saves. What the real Worker does with a request is tested in
 * worker/src.
 */

const cors = {
  'Access-Control-Allow-Origin': APP_URL,
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE',
  'Access-Control-Allow-Headers': 'Content-Type,X-Player-Id,X-Player-Secret,X-Turnstile-Token',
  Vary: 'Origin',
}
const json = (status: number, body: unknown) => ({
  status,
  headers: { ...cors, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const player = {
  id: '00000000-0000-4000-8000-000000000001',
  secret: '5eed0000000000000000000000000001',
  displayName: 'Jim B',
  registered: true,
}
export const GROUP_ID = '00000000-0000-4000-8000-000000000101'
export const NIGHT_ID = '00000000-0000-4000-8000-000000000201'

type Answer = 'yes' | 'maybe' | 'no'
type SavedResponse = {
  attendance: Answer | null
  ranking: { gameId: string; rank: number; canTeach: boolean }[]
}

export type FakeWorker = {
  /** Every request the page made, in order. */
  requests: Request[]
  /** The night's games by ID. One night's games are enough here, so they are kept apart from it. */
  games: Map<string, Record<string, unknown>>
  response: () => SavedResponse
  /** The plan members see. */
  published: () => PlanTable[] | null
  /** From here on the player is an ordinary member, who may not plan. */
  stopManaging: () => void
}

/** The `n`th person of a fake night: 1 is the player. */
export const personId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/**
 * Answers the API with one group and whatever nights the page has created. With `games`, there is a
 * night already, `NIGHT_ID`, with those games suggested by someone else. `replies` are the replies the
 * organiser plans from, in the order those people joined.
 */
export async function fakeWorker(
  page: Page,
  { games: names = [], replies = [] }: { games?: string[]; replies?: NightResponses } = {},
): Promise<FakeWorker> {
  const requests: Request[] = []
  const nights = new Map<string, Record<string, unknown>>()
  const games = new Map<string, Record<string, unknown>>()
  let response: SavedResponse = { attendance: null, ranking: [] }
  let manages = true
  /** The date options of the night finding a date, and the player's own answers to them. */
  let options: { id: string; startsAt: string }[] = []
  let answers = new Map<string, Answer>()
  let best: string | null = null
  /** Whether the poll takes I can host, and the dates the player can host (FR-DP-10). */
  let hosting = false
  let hosts = new Set<string>()
  let plan: { tables: PlanTable[]; published: PlanTable[] | null } | null = null

  const addNight = (id: string, startsAt: string | null, location: string | null) =>
    nights.set(id, {
      id,
      startsAt,
      location,
      groupId: GROUP_ID,
      groupName: 'Thursday Games',
      status: startsAt === null ? 'finding_date' : 'open',
    })
  if (names.length > 0) addNight(NIGHT_ID, '2099-01-08T19:00:00.000Z', 'The Dice Box')
  names.forEach((name, i) => {
    const id = `00000000-0000-4000-8000-${String(301 + i).padStart(12, '0')}`
    games.set(id, { id, name, preferredPlayers: 3, minPlayers: null, maxPlayers: null, canEdit: false })
  })

  const seenTables = (): PublishedTable[] | null =>
    plan?.published?.map(({ gameId, playerIds }, i) => {
      const seats = replies
        .filter(({ playerId }) => playerIds.includes(playerId))
        .map(reply => ({ ...reply, canTeach: reply.ranking.some(ranked => ranked.gameId === gameId && ranked.canTeach) }))
      return {
        number: i + 1,
        gameName: games.get(gameId)!.name as string,
        preferredPlayers: games.get(gameId)!.preferredPlayers as number,
        yours: playerIds.includes(player.id),
        players: arrangeSeats(seats).map(({ playerId, displayName, attendance, teaching }) => ({
          displayName,
          you: playerId === player.id,
          maybe: attendance === 'maybe',
          teaching,
        })),
      }
    }) ?? null

  const plannedReply = replies.find(({ playerId }) => playerId === player.id)?.attendance ?? null
  const summary = (id: string) => ({
    ...nights.get(id),
    dateOptionCount: options.length,
    myAttendance: response.attendance ?? plannedReply,
  })
  /** What the member sees of each date: counts from the player's own answers alone. */
  const dateOptions = () =>
    options.map(({ id, startsAt }) => ({
      id,
      startsAt,
      yes: answers.get(id) === 'yes' ? 1 : 0,
      maybe: answers.get(id) === 'maybe' ? 1 : 0,
      best: best === id ? 1 : 0,
      enough: false,
      myAnswer: answers.get(id) ?? null,
      myBest: best === id,
      // As the Worker has it: counts while the poll takes I can host, and names only for whoever manages.
      ...(hosting
        ? {
            hosts: hosts.has(id) ? 1 : 0,
            myHost: hosts.has(id),
            ...(manages ? { hostNames: hosts.has(id) ? [player.displayName] : [] } : {}),
          }
        : {}),
    }))
  const detail = (id: string) => {
    const { status } = nights.get(id)!
    const finding = status === 'finding_date'
    const open = status === 'open' || finding
    const { attendance, ranking } = response
    const coming = attendance === 'yes' || attendance === 'maybe'
    return {
      ...summary(id),
      suggestions: [...games.values()].map(game => {
        const ranked = coming ? ranking.find(({ gameId }) => gameId === game.id) : undefined
        return { ...game, rankedBy: ranked ? 1 : 0, teachers: ranked?.canTeach && attendance === 'yes' ? 1 : 0 }
      }),
      attendees:
        replies.length > 0
          ? replies.map(reply => ({ displayName: reply.displayName, attendance: reply.attendance }))
          : coming
            ? [{ displayName: player.displayName, attendance }]
            : [],
      declined: attendance === 'no' ? 1 : 0,
      // As the Worker has it: while finding a date, a response needs a Yes or Maybe to some date.
      canRespond: open && (!finding || [...answers.values()].some(answer => answer !== 'no')),
      canSuggest: finding ? [...answers.values()].includes('yes') : open && attendance === 'yes',
      dateOptions: dateOptions(),
      hosting,
      canEdit: manages && status !== 'cancelled',
      canPlan: manages && !finding && status !== 'cancelled',
      tablesPublished: plan?.published != null,
      yourTable: seenTables()?.find(({ yours }) => yours) ?? null,
      canDelete: true,
      // The app must open a night from a newer Worker than it was built for.
      addedInALaterVersion: true,
    }
  }

  await page.addInitScript(stored => localStorage.setItem('gameseater.player', stored), JSON.stringify(player))
  await page.route('https://*.workers.dev/**', async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    requests.push(request)
    const { pathname } = new URL(request.url())
    if (pathname === '/groups') {
      return route.fulfill(json(200, [{ id: GROUP_ID, name: 'Thursday Games', memberCount: 9, role: 'admin' }]))
    }
    if (pathname === `/groups/${GROUP_ID}/locations`) return route.fulfill(json(200, ['The Dice Box', 'The Cardboard Café']))
    // Games from the group's earlier nights, so not any this page has added.
    if (pathname === `/groups/${GROUP_ID}/games`) {
      return route.fulfill(json(200, ['Café International', ...Array.from({ length: 9 }, (_, i) => `Cafe ${i + 1}`)]))
    }
    if (pathname === `/groups/${GROUP_ID}/nights`) {
      const made = request.postDataJSON() as {
        id: string
        startsAt?: string
        location?: string
        dateOptions?: typeof options
        hosting?: boolean
      }
      addNight(made.id, made.startsAt ?? null, made.location ?? null)
      options = made.dateOptions ?? []
      hosting = made.hosting === true
      return route.fulfill(json(201, detail(made.id)))
    }
    if (pathname === '/nights') return route.fulfill(json(200, [...nights.keys()].map(summary)))
    if (pathname.startsWith('/suggestions/')) {
      const id = pathname.replace('/suggestions/', '')
      const change = request.postDataJSON() as Record<string, unknown>
      if (change.withdraw) games.delete(id)
      else games.set(id, { ...games.get(id), ...change })
      return route.fulfill(json(200, detail([...nights.keys()][0]!)))
    }
    const id = pathname.split('/')[2]!
    const night = nights.get(id)
    if (!night) return route.fulfill(json(404, { error: 'not-found' }))
    if (pathname.endsWith('/my-response')) {
      if (request.method() === 'GET') return route.fulfill(json(200, response))
      const saved = request.postDataJSON() as SavedResponse
      if (!saved.ranking.every(({ gameId }) => games.has(gameId))) return route.fulfill(json(409, { error: 'game-gone' }))
      // Like the Worker, a No holds no ranking.
      response = saved.attendance === 'no' ? { ...saved, ranking: [] } : { ...saved, attendance: saved.attendance ?? null }
      return route.fulfill(json(200, detail(id)))
    }
    if (pathname.endsWith('/suggestions')) {
      // A name that starts "Theirs" stands in for a game someone else suggested.
      const game = request.postDataJSON() as { id: string; name: string }
      games.set(game.id, { ...game, canEdit: !game.name.startsWith('Theirs') })
      return route.fulfill(json(201, detail(id)))
    }
    if (pathname.endsWith('/date-options')) {
      options = (request.postDataJSON() as { options: typeof options }).options
      for (const kept of [...answers.keys()]) if (!options.some(({ id }) => id === kept)) answers.delete(kept)
      return route.fulfill(json(200, detail(id)))
    }
    if (pathname.endsWith('/my-date-answers')) {
      const saved = request.postDataJSON() as {
        answers: { optionId: string; answer: Answer; canHost?: boolean }[]
        best: string | null
      }
      if (!hosting && saved.answers.some(({ canHost }) => canHost)) return route.fulfill(json(409, { error: 'hosting-off' }))
      answers = new Map(saved.answers.map(({ optionId, answer }) => [optionId, answer]))
      best = saved.best
      hosts = new Set(saved.answers.filter(({ canHost }) => canHost).map(({ optionId }) => optionId))
      return route.fulfill(json(200, detail(id)))
    }
    if (pathname.endsWith('/pick-date')) {
      const pick = request.postDataJSON() as { optionId: string; location?: string }
      const picked = options.find(({ id: optionId }) => optionId === pick.optionId)!
      nights.set(id, { ...night, status: 'open', startsAt: picked.startsAt, location: pick.location ?? night.location })
      // The member's answer for the date is their attendance (FR-DP-6).
      response = { ...response, attendance: answers.get(picked.id) ?? null }
      options = []
      answers = new Map()
      best = null
      hosts = new Set()
      return route.fulfill(json(200, detail(id)))
    }
    if (pathname.endsWith('/plan')) return route.fulfill(json(200, seenTables()))
    if (pathname.endsWith('/responses') || pathname.endsWith('/plans')) {
      if (!manages) return route.fulfill(json(403, { error: 'forbidden' }))
      if (pathname.endsWith('/responses')) return route.fulfill(json(200, replies))
      if (request.method() === 'POST') {
        if (night.status !== 'locked') return route.fulfill(json(409, { error: 'night-closed' }))
        const { tables, publish } = request.postDataJSON() as { tables: PlanTable[]; publish: boolean }
        plan = { tables, published: publish ? tables : (plan?.published ?? null) }
      }
      return route.fulfill(json(200, { notReplied: ['Gus L', 'Hana J'], plan }))
    }
    if (request.method() === 'PATCH') {
      const change = request.postDataJSON() as { locked?: boolean; location?: string; cancel?: boolean; hosting?: boolean }
      if (change.hosting !== undefined) {
        // Turning it off clears every tick, as the Worker does.
        hosting = change.hosting
        if (!hosting) hosts = new Set()
        return route.fulfill(json(200, detail(id)))
      }
      if (change.location !== undefined && !change.cancel && change.locked === undefined) {
        nights.set(id, { ...night, location: change.location })
        return route.fulfill(json(200, detail(id)))
      }
      const status = change.locked === undefined ? 'cancelled' : change.locked ? 'locked' : 'open'
      if (status !== 'locked') plan = null
      nights.set(id, { ...night, status })
    }
    return route.fulfill(json(200, detail(id)))
  })
  return {
    requests,
    games,
    response: () => response,
    published: () => plan?.published ?? null,
    stopManaging: () => {
      manages = false
    },
  }
}
