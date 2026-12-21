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

type SavedResponse = {
  attendance: 'yes' | 'maybe' | 'no' | null
  ranking: { gameId: string; rank: number; canTeach: boolean }[]
}

export type FakeWorker = {
  /** Every request the page made, in order. */
  requests: Request[]
  /** The night's games by ID. One night's games are enough here, so they are kept apart from it. */
  games: Map<string, Record<string, unknown>>
  response: () => SavedResponse
}

/**
 * Answers the API with one group and whatever nights the page has created. With `games`, there is a
 * night already, `NIGHT_ID`, with those games suggested by someone else.
 */
export async function fakeWorker(page: Page, { games: names = [] }: { games?: string[] } = {}): Promise<FakeWorker> {
  const requests: Request[] = []
  const nights = new Map<string, Record<string, unknown>>()
  const games = new Map<string, Record<string, unknown>>()
  let response: SavedResponse = { attendance: null, ranking: [] }

  const addNight = (id: string, startsAt: string, location: string) =>
    nights.set(id, { id, startsAt, location, groupId: GROUP_ID, groupName: 'Thursday Games', status: 'open' })
  if (names.length > 0) addNight(NIGHT_ID, '2099-01-08T19:00:00.000Z', 'The Dice Box')
  names.forEach((name, i) => {
    const id = `00000000-0000-4000-8000-${String(301 + i).padStart(12, '0')}`
    games.set(id, { id, name, preferredPlayers: 3, minPlayers: null, maxPlayers: null, canEdit: false })
  })

  const summary = (id: string) => ({ ...nights.get(id), myAttendance: response.attendance })
  const detail = (id: string) => {
    const open = nights.get(id)!.status === 'open'
    const { attendance, ranking } = response
    const coming = attendance === 'yes' || attendance === 'maybe'
    return {
      ...summary(id),
      suggestions: [...games.values()].map(game => {
        const ranked = coming ? ranking.find(({ gameId }) => gameId === game.id) : undefined
        return { ...game, rankedBy: ranked ? 1 : 0, teachers: ranked?.canTeach && attendance === 'yes' ? 1 : 0 }
      }),
      attendees: coming ? [{ displayName: player.displayName, attendance }] : [],
      declined: attendance === 'no' ? 1 : 0,
      canSuggest: open,
      canEdit: open,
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
      const { id, startsAt, location } = request.postDataJSON() as Record<string, string>
      addNight(id!, startsAt!, location!)
      return route.fulfill(json(201, detail(id!)))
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
      response = saved
      return route.fulfill(json(200, detail(id)))
    }
    if (pathname.endsWith('/suggestions')) {
      // A name that starts "Theirs" stands in for a game someone else suggested.
      const game = request.postDataJSON() as { id: string; name: string }
      games.set(game.id, { ...game, canEdit: !game.name.startsWith('Theirs') })
      return route.fulfill(json(201, detail(id)))
    }
    if (request.method() === 'PATCH') nights.set(id, { ...night, status: 'cancelled' })
    return route.fulfill(json(200, detail(id)))
  })
  return { requests, games, response: () => response }
}
