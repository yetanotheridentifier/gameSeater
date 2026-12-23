import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { groupDetailSchema, groupListSchema, groupWithCodeSchema, invitePreviewSchema } from './groups.ts'
import { playerViewSchema } from './identity.ts'
import { nightDetailSchema, nightListSchema } from './nights.ts'
import { planningSchema, publishedPlanSchema } from './plans.ts'
import { myResponseSchema, nightResponsesSchema } from './responses.ts'

/**
 * The Worker is updated before every installed app is, so an app must open answers that carry fields a
 * later version added: at any depth, they are left out of what it reads. The fields it does know are
 * still checked. Request bodies are the opposite, strict: each schema's own tests refuse unknown fields.
 */

const ID = '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b'
const summary = {
  id: ID,
  groupId: ID,
  groupName: 'Thursday Games',
  startsAt: '2027-01-07T19:00:00.000Z',
  location: 'The Dice Box',
  status: 'open',
  dateOptionCount: 0,
  myAttendance: 'maybe',
}
const findingDate = { ...summary, startsAt: null, location: null, status: 'finding_date', dateOptionCount: 2, myAttendance: null }
const group = {
  id: ID,
  name: 'Thursday Games',
  role: 'member',
  codeIssuedAt: '2026-12-01T00:00:00.000Z',
  members: [{ id: ID, displayName: 'Jim B', role: 'admin' }],
}
const ranking = [{ gameId: ID, rank: 1, canTeach: true }]
const publishedTable = {
  number: 1,
  gameName: 'Heat',
  preferredPlayers: 5,
  yours: true,
  players: [{ displayName: 'Jim B', you: true, maybe: false, teaching: true }],
}
const planTables = [{ gameId: ID, playerIds: [ID] }]

const answers: [string, z.ZodType, unknown][] = [
  ['a player', playerViewSchema, { id: ID, displayName: 'Jim B' }],
  ['the list of groups', groupListSchema, [{ id: ID, name: 'Thursday Games', memberCount: 9, role: 'admin' }]],
  ['a group', groupDetailSchema, group],
  ['a group with its code', groupWithCodeSchema, { group, joinCode: 'seedthursdaygame' }],
  ['an invite', invitePreviewSchema, { id: ID, name: 'Thursday Games', memberNames: ['Jim B'] }],
  [
    'the list of nights',
    nightListSchema,
    [
      summary,
      findingDate,
      { ...findingDate, earliestOptionAt: '2027-01-11T19:00:00.000Z', answeredAnyDate: false },
      { ...findingDate, earliestOptionAt: null, answeredAnyDate: true },
    ],
  ],
  [
    'a night',
    nightDetailSchema,
    {
      ...summary,
      attendees: [{ displayName: 'Jim B', attendance: 'yes' }],
      declined: 1,
      suggestions: [
        {
          id: ID,
          name: 'Heat',
          preferredPlayers: 5,
          minPlayers: null,
          maxPlayers: 6,
          canEdit: true,
          rankedBy: 3,
          teachers: 1,
        },
      ],
      canRespond: true,
      canSuggest: true,
      dateOptions: [],
      canEdit: false,
      canDelete: false,
      canPlan: false,
      tablesPublished: true,
      yourTable: publishedTable,
    },
  ],
  [
    'a night finding a date',
    nightDetailSchema,
    {
      ...findingDate,
      attendees: [],
      declined: 0,
      suggestions: [],
      canRespond: true,
      canSuggest: false,
      dateOptions: [
        { id: ID, startsAt: '2027-01-07T19:00:00.000Z', yes: 3, maybe: 1, best: 2, enough: true, myAnswer: 'maybe', myBest: false },
      ],
      canEdit: false,
      canDelete: false,
      canPlan: false,
      tablesPublished: false,
      yourTable: null,
    },
  ],
  ['the published plan', publishedPlanSchema, [publishedTable]],
  [
    'the plan being made',
    planningSchema,
    { notReplied: ['Hana J'], plan: { tables: planTables, published: planTables }, updatedPlan: true },
  ],
  ['a player’s own response', myResponseSchema, { attendance: 'yes', ranking }],
  ['a night’s responses', nightResponsesSchema, [{ playerId: ID, displayName: 'Jim B', attendance: 'yes', ranking }]],
]

/** The same answer with a field no version knows added to every object in it. */
function withUnknownFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withUnknownFields)
  if (typeof value !== 'object' || value === null) return value
  const fields = Object.entries(value).map(([name, field]) => [name, withUnknownFields(field)])
  return { ...Object.fromEntries(fields), addedLater: { by: 'a newer server' } }
}

/** The same answer with the first field of each object in it, in turn, made something it cannot be. */
function withBadFields(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap((item, i) => withBadFields(item).map(bad => value.with(i, bad)))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([name, field]) =>
    [{ not: 'valid' }, ...withBadFields(field)].map(bad => ({ ...value, [name]: bad })),
  )
}

describe.each(answers)('%s', (_label, schema, answer) => {
  it('is read as it stands', () => {
    expect(schema.parse(answer)).toEqual(answer)
  })

  it('is read the same with unknown fields in it, which are left out', () => {
    expect(schema.parse(withUnknownFields(answer))).toEqual(answer)
  })

  it('is refused when any field it knows is wrong', () => {
    const bad = withBadFields(answer)
    expect(bad.length).toBeGreaterThan(0)
    for (const wrong of bad) expect(schema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false)
  })
})
