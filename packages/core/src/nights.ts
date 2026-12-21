/**
 * Game nights (FR-GN-1 to 6): the date, place and share link of a night, when it is purged, and the
 * request and answer bodies of the night endpoints. The client and the Worker validate with these
 * same schemas.
 */
import { z } from 'zod'
import { groupIdSchema, groupNameSchema } from './groups.ts'
import { displayNameSchema, freeTextSchema, playerIdSchema } from './identity.ts'
import { publishedTableSchema } from './plans.ts'
import { comingSchema, replySchema } from './responses.ts'
import { suggestionSchema } from './suggestions.ts'

export const NIGHT_LIMITS = Object.freeze({
  /** A night is kept for this many calendar months after it starts, then purged (requirements.md). */
  keptMonths: 3,
  /**
   * More hours than any calendar day has in any zone (25, or 24.5, when the clocks go back). A night
   * that started this long ago is past wherever it was, so its zone need not be looked at.
   */
  longestDayHours: 48,
  /** Longest IANA time zone name accepted; the longest in use has 32 characters. */
  timeZoneMax: 64,
})

/** A night ID: a UUIDv4 the client makes, like a player ID. */
export const nightIdSchema = playerIdSchema

/**
 * When a night starts, as `Date.prototype.toISOString` writes it: UTC with milliseconds. One fixed
 * form, so start times compare as text in the database, which the lists and the purge rely on.
 */
export const startsAtSchema = z.iso.datetime({ precision: 3 })

/**
 * The shape of an IANA time zone name. Not checked against a list, since the phone's list can be
 * newer than the server's. It is the zone the night was made in, whose midnight ends its day
 * (`nightIsPast`); times are shown in the viewer's zone.
 */
export const timeZoneSchema = z
  .string()
  .max(NIGHT_LIMITS.timeZoneMax)
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/, 'must be an IANA time zone name')

/** Letters and digits of any script with their accents, punctuation, `+` and spaces: no markup, control or emoji. */
const LOCATION_CHARACTERS = /^[\p{L}\p{M}\p{N}\p{P}+ ]+$/u

/** Where a night is (FR-GN-2): tidied like a name, then 1 to 200 characters from the allowed set. */
export const locationSchema = freeTextSchema(LOCATION_CHARACTERS, 'use letters, digits, spaces and punctuation')

/** `GET /groups/:groupId/locations`: the group's past locations that start with what was typed. */
export const locationListSchema = z.array(locationSchema)

/** `POST /groups/:groupId/nights`: the client's new night ID, and the night. */
export const createNightBodySchema = z.strictObject({
  id: nightIdSchema,
  startsAt: startsAtSchema,
  /** The creator's IANA time zone (NFR-8). */
  timeZone: timeZoneSchema,
  location: locationSchema,
})
export type CreateNightBody = z.infer<typeof createNightBodySchema>

/** `PATCH /nights/:nightId`, for the organiser and group admins: edit, cancel (FR-GN-4), lock or unlock (FR-TP-1). */
export const updateNightBodySchema = z.union([
  z.strictObject({ startsAt: startsAtSchema, location: locationSchema }),
  z.strictObject({ cancel: z.literal(true) }),
  z.strictObject({ locked: z.boolean() }),
])
export type UpdateNightBody = z.infer<typeof updateNightBodySchema>

/** `GET /nights`: `?from=now` (or nothing) for upcoming nights, `?to=now` for past ones. */
export const nightListQuerySchema = z
  .union([z.strictObject({ from: z.literal('now').optional() }), z.strictObject({ to: z.literal('now') })])
  .transform((query): NightList => ('to' in query ? 'past' : 'upcoming'))
export type NightList = 'upcoming' | 'past'

/** One night in a list (S5). */
export const nightSummarySchema = z.object({
  id: nightIdSchema,
  groupId: groupIdSchema,
  groupName: groupNameSchema,
  startsAt: startsAtSchema,
  location: locationSchema,
  status: z.enum(['open', 'locked', 'cancelled']),
  /** The caller's own reply, or null before they have replied. */
  myAttendance: replySchema.nullable(),
})
export type NightSummary = z.infer<typeof nightSummarySchema>
export const nightListSchema = z.array(nightSummarySchema)

/**
 * A night as the caller sees it (S6): who is coming, its games, oldest suggestion first, and what the
 * caller may do. Of other members' responses it says who is coming and counts, never anyone's ranking
 * (FR-RP-6). Nor does it say that a draft plan exists, even to whoever manages the night.
 */
export const nightDetailSchema = nightSummarySchema.extend({
  /** Members who said Yes, then those who said Maybe. */
  attendees: z.array(z.object({ displayName: displayNameSchema, attendance: comingSchema })),
  /** How many members said No. */
  declined: z.number().int().nonnegative(),
  suggestions: z.array(suggestionSchema),
  /** The night is open and not past, so any member may suggest a game (FR-GS-1) and respond (FR-RP-5). */
  canSuggest: z.boolean(),
  /** The organiser or a group admin, while the night is not cancelled: they may edit and cancel it. */
  canEdit: z.boolean(),
  /**
   * A group admin: they may delete the night before it is purged and, while it takes games, withdraw
   * anyone's game.
   */
  canDelete: z.boolean(),
  /**
   * The organiser or a group admin, while the night is neither cancelled nor past: they may lock and unlock
   * it, and plan and publish its tables (FR-TP-1).
   */
  canPlan: z.boolean(),
  /** A plan is published, so every member can see its tables (FR-TP-7). An unlocked night never has one. */
  tablesPublished: z.boolean(),
  /** The caller's own table in the published plan. */
  yourTable: publishedTableSchema.nullable(),
})
export type NightDetail = z.infer<typeof nightDetailSchema>

/**
 * Whether a night is over, and so listed under Past (FR-GN-5). A night has no end time, so it lasts to
 * the end of the calendar day it starts on in its own zone, whatever zone it is viewed from. Compares
 * the date there now with the date it started on, so days of 23 or 25 hours, and days with no midnight,
 * need no special case. This is the only statement of the rule.
 */
export function nightIsPast({ startsAt, timeZone }: { startsAt: string; timeZone: string }, now: Date): boolean {
  const start = new Date(startsAt)
  if (now <= start) return false
  if (startsAt < certainlyPastBefore(now)) return true
  const day = calendarDay(timeZone)
  return day.format(now) !== day.format(start)
}

/**
 * A start before which every night is past, so a query can leave those out without knowing zones. It
 * only narrows: `nightIsPast` decides for the rest.
 */
export function certainlyPastBefore(now: Date): string {
  return new Date(now.getTime() - NIGHT_LIMITS.longestDayHours * 3_600_000).toISOString()
}

/** Writes the calendar date in a zone, or in UTC when this runtime does not know the zone. */
function calendarDay(timeZone: string): Intl.DateTimeFormat {
  const date = { year: 'numeric', month: 'numeric', day: 'numeric' } as const
  try {
    return new Intl.DateTimeFormat('en-US', { ...date, timeZone })
  } catch {
    return new Intl.DateTimeFormat('en-US', { ...date, timeZone: 'UTC' })
  }
}

/**
 * The latest start a night can have and still be purged at `now`: every night that started at or
 * before it is due. A night is due the moment 3 calendar months have passed since it started, both
 * read as UTC dates and times. When the day does not exist three months on (30 November has no 30
 * February), it is due as the following month begins, so no night goes before its 3 months are up.
 */
export function purgeCutoff(now: Date): string {
  const targetMonth = now.getUTCMonth() - NIGHT_LIMITS.keptMonths
  const sameTime = new Date(now)
  // Setting the month alone rolls a day the month lacks over into the next month...
  sameTime.setUTCMonth(targetMonth)
  // ...where the cutoff is the end of the month instead: all of it is over 3 months old by then.
  const monthEnd = Date.UTC(now.getUTCFullYear(), targetMonth + 1, 1) - 1
  return new Date(Math.min(sameTime.getTime(), monthEnd)).toISOString()
}

/** The link the Share action copies (FR-GN-6). It opens the night for members of its group only. */
export function nightLink(origin: string, nightId: string): string {
  return `${origin}/n/${encodeURIComponent(nightId)}`
}

/** The night ID in a share link's path, `invalid` for a night link without one, or null for another page. */
export function parseNightPath(path: string): string | 'invalid' | null {
  const match = /^\/n\/([^/]*)\/?$/.exec(path)
  if (!match) return null
  const id = nightIdSchema.safeParse(match[1])
  return id.success ? id.data : 'invalid'
}

export type NightTime = { weekday: string; day: string; month: string; time: string; date: string }

/** A start time in the viewer's zone (or `timeZone`) and 24-hour time (NFR-12): `Thu 7 Jan`, `19:00`. */
export function nightTime(startsAt: string, timeZone?: string): NightTime {
  // en-US only for its three-letter month names (en-GB writes "Sept"); the order here is our own.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(startsAt))
  const part = (type: string) => parts.find(candidate => candidate.type === type)?.value ?? ''
  const [weekday, day, month] = [part('weekday'), part('day'), part('month')]
  return { weekday, day, month, time: `${part('hour')}:${part('minute')}`, date: `${weekday} ${day} ${month}` }
}
