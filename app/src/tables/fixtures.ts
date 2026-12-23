import type { NightDetail, NightResponses, PlanTable, PublishedTable, Suggestion } from '@gameseater/core'
import { vi } from 'vitest'
import type { NightsApi } from '../nights/Nights.tsx'

/** The night the designs plan (docs/design/screens/tables), for the tests of these screens. */

/** The plan calls, for the fake API of a test that is about something else: nobody has replied, nothing is planned. */
export const planCalls = () => ({
  lockNight: vi.fn<NightsApi['lockNight']>(async () => locked()),
  getResponses: vi.fn<NightsApi['getResponses']>(async () => []),
  getPlanning: vi.fn<NightsApi['getPlanning']>(async () => ({ notReplied: [], plan: null })),
  savePlan: vi.fn<NightsApi['savePlan']>(async () => ({ notReplied: [], plan: null })),
  getPlan: vi.fn<NightsApi['getPlan']>(async () => null),
})

/** The date poll calls, for the fake API of a test that is about something else. */
export const dateCalls = () => ({
  replaceDateOptions: vi.fn<NightsApi['replaceDateOptions']>(async () => locked()),
  saveDateAnswers: vi.fn<NightsApi['saveDateAnswers']>(async () => locked()),
  pickDate: vi.fn<NightsApi['pickDate']>(async () => locked()),
})

export const me = {
  id: '00000000-0000-4000-8000-000000000001',
  secret: '5eed0000000000000000000000000001',
  displayName: 'Jim B',
  registered: true,
}
export const NIGHT = '00000000-0000-4000-8000-000000000201'

const GAMES = ['Brass: Birmingham', 'Cascadia', 'Ark Nova'] as const
const PLAYERS = ['Jim B', 'Sam K', 'Alex P', 'Priya R', 'Chris T', 'Dan W', 'Ellie M', 'Fran O'] as const
type PlayerName = (typeof PLAYERS)[number]

export const [BRASS, CASCADIA, ARK_NOVA] = GAMES.map((_, i) => `00000000-0000-4000-8000-00000000030${i + 1}`) as [
  string,
  string,
  string,
]
export const playerNamed = (name: PlayerName) => `00000000-0000-4000-8000-00000000000${PLAYERS.indexOf(name) + 1}`

const game = (id: string, name: string, preferredPlayers: number, minPlayers: number, maxPlayers: number): Suggestion => ({
  id,
  name,
  preferredPlayers,
  minPlayers,
  maxPlayers,
  canEdit: false,
  rankedBy: 1,
  teachers: 1,
})
export const suggestions = [
  game(BRASS, 'Brass: Birmingham', 4, 3, 4),
  game(CASCADIA, 'Cascadia', 3, 2, 4),
  game(ARK_NOVA, 'Ark Nova', 3, 3, 4),
]

/** A response ranking the games in order; the first can be taught with `teaches`. */
const reply = (displayName: PlayerName, attendance: 'yes' | 'maybe', games: string[], teaches = false): NightResponses[number] => ({
  playerId: playerNamed(displayName),
  displayName,
  attendance,
  ranking: games.map((gameId, i) => ({ gameId, rank: i + 1, canTeach: teaches && i === 0 })),
})
export const responses: NightResponses = [
  reply('Jim B', 'yes', [BRASS], true),
  reply('Sam K', 'yes', [BRASS]),
  reply('Alex P', 'yes', [ARK_NOVA, BRASS]),
  reply('Priya R', 'yes', [BRASS]),
  reply('Chris T', 'yes', [CASCADIA], true),
  reply('Dan W', 'yes', [BRASS, CASCADIA, ARK_NOVA]),
  reply('Ellie M', 'maybe', [CASCADIA]),
  reply('Fran O', 'maybe', [ARK_NOVA]),
]

export const seat = (gameId: string, ...names: PlayerName[]): PlanTable => ({ gameId, playerIds: names.map(playerNamed).sort() })
/** PlanDraft: everyone but Fran O has a seat, and nothing stops it being published. */
export const drafted = [
  seat(BRASS, 'Jim B', 'Sam K', 'Alex P', 'Priya R'),
  seat(CASCADIA, 'Chris T', 'Dan W', 'Ellie M'),
]

export const night = (overrides: Partial<NightDetail> = {}): NightDetail => ({
  id: NIGHT,
  groupId: '00000000-0000-4000-8000-000000000101',
  groupName: 'Thursday Games',
  startsAt: new Date(2099, 0, 8, 19).toISOString(),
  location: 'The Dice Box',
  status: 'open',
  dateOptionCount: 0,
  myAttendance: 'yes',
  attendees: responses.map(({ displayName, attendance }) => ({ displayName, attendance })),
  declined: 0,
  suggestions,
  canRespond: true,
  canSuggest: true,
  dateOptions: [],
  canEdit: true,
  canDelete: false,
  canPlan: true,
  tablesPublished: false,
  yourTable: null,
  ...overrides,
})
export const locked = (overrides: Partial<NightDetail> = {}) => night({ status: 'locked', canSuggest: false, canRespond: false, ...overrides })

const member = (displayName: string | null, marks: Partial<PublishedTable['players'][number]> = {}) => ({
  displayName,
  you: false,
  maybe: false,
  teaching: false,
  ...marks,
})
/** The published plan as Dan W sees it, once Chris T can no longer teach Cascadia. */
export const published: PublishedTable[] = [
  {
    number: 1,
    gameName: 'Brass: Birmingham',
    preferredPlayers: 4,
    yours: false,
    players: [member('Jim B', { teaching: true }), member('Sam K'), member('Alex P'), member(null)],
  },
  {
    number: 2,
    gameName: 'Cascadia',
    preferredPlayers: 3,
    yours: true,
    players: [member('Chris T'), member('Dan W', { you: true }), member('Ellie M', { maybe: true })],
  },
]
