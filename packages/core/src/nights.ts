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
 * An IANA time zone name this runtime knows (`Intl.DateTimeFormat` throws for any other). It is the
 * night's zone: the organiser's by default, or the one they chose, in which every time of the night is
 * read and shown (NFR-12) and whose midnight ends its day (`nightIsPast`).
 */
export const timeZoneSchema = z
  .string()
  .max(NIGHT_LIMITS.timeZoneMax)
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/, 'must be an IANA time zone name')
  .refine(zone => zoneFormatter(zone) !== null, 'must be an IANA time zone name')

/** Letters and digits of any script with their accents, punctuation, `+` and spaces: no markup, control or emoji. */
const LOCATION_CHARACTERS = /^[\p{L}\p{M}\p{N}\p{P}+ ]+$/u

/** Where a night is (FR-GN-2): tidied like a name, then 1 to 200 characters from the allowed set. */
export const locationSchema = freeTextSchema(LOCATION_CHARACTERS, 'use letters, digits, spaces and punctuation')

/** `GET /groups/:groupId/locations`: the group's past locations that start with what was typed. */
export const locationListSchema = z.array(locationSchema)

export const DATE_POLL_LIMITS = Object.freeze({
  /** Fewest and most date options a night finding a date holds (FR-DP-1, FR-DP-5). */
  optionsMin: 2,
  optionsMax: 8,
})

/** A date option ID: a UUIDv4 the client makes, like a night ID. */
export const dateOptionIdSchema = playerIdSchema

/** One date option (FR-DP-1): its ID and when the night would start. */
export const dateOptionSchema = z.strictObject({ id: dateOptionIdSchema, startsAt: startsAtSchema })

/**
 * The date options of a night finding a date, whole: 2 to 8, no two the same option or at the same
 * start. Whether each is in the future when added depends on the clock, so the Worker checks that.
 */
export const dateOptionsSchema = z
  .array(dateOptionSchema)
  .min(DATE_POLL_LIMITS.optionsMin)
  .max(DATE_POLL_LIMITS.optionsMax)
  .refine(list => new Set(list.map(option => option.id)).size === list.length, 'must not repeat an option')
  .refine(list => new Set(list.map(option => option.startsAt)).size === list.length, 'must not repeat a start time')

/**
 * `POST /groups/:groupId/nights`: the client's new night ID, and the night: with its date (FR-GN-1), or
 * with date options for the group to answer and a location only if it is known (Find a date, FR-DP-1).
 */
export const createNightBodySchema = z.union([
  z.strictObject({
    id: nightIdSchema,
    startsAt: startsAtSchema,
    /** The night's IANA time zone: the creator's, unless they chose another (NFR-8, NFR-12). */
    timeZone: timeZoneSchema,
    location: locationSchema,
  }),
  z.strictObject({
    id: nightIdSchema,
    timeZone: timeZoneSchema,
    location: locationSchema.optional(),
    dateOptions: dateOptionsSchema,
    /** I can host (FR-DP-10): members may offer to host a date. Off when left out. */
    hosting: z.boolean().optional(),
  }),
])
export type CreateNightBody = z.infer<typeof createNightBodySchema>

/**
 * `PATCH /nights/:nightId`, for the organiser and group admins: edit, cancel (FR-GN-4), lock or unlock
 * (FR-TP-1). An edit may move the night to another time zone, with the start it means there. A night
 * still finding a date has no start to edit, only its location, whether it takes I can host (FR-DP-10),
 * and its time zone, which moves every date option to the same date and time on the clock of the new zone
 * (FR-DP-5).
 */
export const updateNightBodySchema = z.union([
  z.strictObject({ startsAt: startsAtSchema, timeZone: timeZoneSchema.optional(), location: locationSchema }),
  z.strictObject({ location: locationSchema }),
  z.strictObject({ timeZone: timeZoneSchema }),
  z.strictObject({ hosting: z.boolean() }),
  z.strictObject({ cancel: z.literal(true) }),
  z.strictObject({ locked: z.boolean() }),
])
export type UpdateNightBody = z.infer<typeof updateNightBodySchema>

/** `GET /nights`: `?from=now` (or nothing) for upcoming nights, `?to=now` for past ones. */
export const nightListQuerySchema = z
  .union([z.strictObject({ from: z.literal('now').optional() }), z.strictObject({ to: z.literal('now') })])
  .transform((query): NightList => ('to' in query ? 'past' : 'upcoming'))
export type NightList = 'upcoming' | 'past'

/**
 * One night in a list (S5). A night finding a date (FR-DP-8) has no start, maybe no location, and its
 * number of date options instead; it keeps them if it is cancelled before a date is picked.
 */
export const nightSummarySchema = z.object({
  id: nightIdSchema,
  groupId: groupIdSchema,
  groupName: groupNameSchema,
  startsAt: startsAtSchema.nullable(),
  location: locationSchema.nullable(),
  status: z.enum(['finding_date', 'open', 'locked', 'cancelled']),
  /** How many date options the night has: none once its date is picked. */
  dateOptionCount: z.number().int().nonnegative(),
  /** The caller's own reply, or null before they have replied. */
  myAttendance: replySchema.nullable(),
  /**
   * Only in the list, and only for a night finding a date: the start of its earliest option still to come,
   * or null when none is. Optional so a list from before it was sent still reads.
   */
  earliestOptionAt: startsAtSchema.nullable().optional(),
  /** Only in the list, for a night finding a date: whether the caller has answered any of its options. */
  answeredAnyDate: z.boolean().optional(),
  /**
   * The night's zone, which writes every time of it (`nightTime`). Optional so a night from before it was
   * sent still reads, in the viewer's zone.
   */
  timeZone: timeZoneSchema.optional(),
})
export type NightSummary = z.infer<typeof nightSummarySchema>
export const nightListSchema = z.array(nightSummarySchema)

/**
 * One date option as the caller sees it (FR-DP-4): how many members said Yes and Maybe to it and marked
 * it Best for me, as counts without names, whether it is Enough, and the caller's own answer.
 */
export const dateOptionViewSchema = z.object({
  id: dateOptionIdSchema,
  startsAt: startsAtSchema,
  yes: z.number().int().nonnegative(),
  maybe: z.number().int().nonnegative(),
  best: z.number().int().nonnegative(),
  /** Its Yes count reaches the smallest min players among the games of the members who said Yes to it. */
  enough: z.boolean(),
  myAnswer: replySchema.nullable(),
  myBest: z.boolean(),
  /**
   * Only while the poll takes I can host (FR-DP-10): how many members can host this date, and whether the
   * caller is one. Optional, like the names, so the app reads a night from a Worker that does not send them.
   */
  hosts: z.number().int().nonnegative().optional(),
  myHost: z.boolean().optional(),
  /** Who can host this date, for the organiser and group admins only. Never sent to another member. */
  hostNames: z.array(displayNameSchema).optional(),
})
export type DateOptionView = z.infer<typeof dateOptionViewSchema>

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
  /**
   * The night takes responses: it is open, or finding a date with an option still to come, so any member
   * may rank its games (FR-RP-5, FR-DP-3) and edit or withdraw their own.
   */
  canRespond: z.boolean(),
  /**
   * The caller may suggest a game (FR-GS-1): the night takes responses and the caller has said Yes to it,
   * or, while it is finding a date, to at least one option.
   */
  canSuggest: z.boolean(),
  /** While the night is finding a date, its options, soonest first (FR-DP-4); otherwise none. */
  dateOptions: z.array(dateOptionViewSchema),
  /** The poll takes I can host (FR-DP-10). Optional so a night from before it was sent still reads. */
  hosting: z.boolean().optional(),
  /**
   * The organiser or a group admin, while the night is not cancelled: they may edit and cancel it, and
   * while it is finding a date, change its options and pick one (FR-DP-5, FR-DP-6).
   */
  canEdit: z.boolean(),
  /**
   * A group admin: they may delete the night before it is purged and, while it takes games, withdraw
   * anyone's game.
   */
  canDelete: z.boolean(),
  /**
   * The organiser or a group admin, while the night has a date and is neither cancelled nor past: they may
   * lock and unlock it, and plan and publish its tables (FR-TP-1, FR-DP-7).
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

const clocks = new Map<string, Intl.DateTimeFormat | null>()

/** Writes the date and time on the clock of a zone as numbers; null for a zone this runtime does not know. */
function zoneFormatter(timeZone: string): Intl.DateTimeFormat | null {
  let clock = clocks.get(timeZone)
  if (clock === undefined) {
    try {
      clock = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        hourCycle: 'h23',
      })
    } catch {
      clock = null
    }
    clocks.set(timeZone, clock)
  }
  return clock
}

/** The clock of a zone at a moment, as the UTC time that reads the same: its difference from the moment is the zone's offset. */
function clockReading(clock: Intl.DateTimeFormat, moment: number): number {
  const parts = clock.formatToParts(new Date(moment))
  const part = (type: string) => Number(parts.find(candidate => candidate.type === type)?.value)
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'))
}

const DAY = 86_400_000

/**
 * A date (`2027-03-28`) and a time (`19:00`) on the clock of a zone, as the UTC start `startsAtSchema`
 * takes; null for a zone this runtime does not know, or a date or time that is not one. Without a library,
 * it tries the offsets the zone has a day either side and keeps those that read back as the same clock.
 *
 * - **A time the clocks skip** (the hour that goes missing when they go forward): none read back, so it
 *   moves on by the length of the gap, as a phone's own clock does. 01:30 in London on 28 March 2027 is
 *   02:30 summer time.
 * - **A time the clocks repeat** (when they go back): two read back, and the first is taken. 01:30 in
 *   London on 31 October 2027 is 01:30 summer time, not 01:30 winter time.
 */
export function zonedStart(date: string, time: string, timeZone: string): string | null {
  const clock = zoneFormatter(timeZone)
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const at = /^(\d{2}):(\d{2})$/.exec(time)
  if (!clock || !match || !at) return null
  const [year, month, day, hour, minute] = [match[1], match[2], match[3], at[1], at[2]].map(Number) as [
    number, number, number, number, number,
  ]
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  // Dates such as 30 February roll over into March, and an hour of 25 into the next day: not what was typed.
  const typed = new Date(wall)
  if (typed.getUTCMonth() !== month - 1 || typed.getUTCDate() !== day || hour > 23 || minute > 59) return null
  const before = wall - clockReading(clock, wall - DAY) + (wall - DAY)
  const after = wall - clockReading(clock, wall + DAY) + (wall + DAY)
  const candidates = [before, after].filter(moment => clockReading(clock, moment) === wall)
  // Both offsets read back when the clocks repeat the time; neither when they skip it.
  const moment = candidates.length > 0 ? Math.min(...candidates) : before
  return new Date(moment).toISOString()
}

/** A start as the date and time inputs hold it, read on the clock of a zone: `{ date: '2027-03-28', time: '19:00' }`. */
export function zonedInputs(startsAt: string, timeZone: string): { date: string; time: string } {
  const clock = zoneFormatter(timeZone) ?? zoneFormatter('UTC')!
  const reading = new Date(clockReading(clock, Date.parse(startsAt))).toISOString()
  return { date: reading.slice(0, 10), time: reading.slice(11, 16) }
}

/**
 * Where a night is, to put beside its times when the viewer is somewhere else: "Lisbon time", from the
 * city in its zone name. Empty when the viewer is in that zone (another name for it counts), or the night
 * has none. `viewerZone` is this device's zone, left out to use it.
 */
export function zoneNote(timeZone: string | undefined, viewerZone?: string): string {
  if (timeZone === undefined) return ''
  const canonical = (zone?: string) => {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone
    } catch {
      return undefined
    }
  }
  const night = canonical(timeZone)
  if (night === undefined || night === canonical(viewerZone)) return ''
  const city = (night.split('/').pop() ?? night).replaceAll('_', ' ')
  return /^[A-Z]{2,}$/.test(city) ? city : `${city} time`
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

/**
 * A start time in the viewer's zone (or `timeZone`) and 24-hour time (NFR-12): `Thu 7 Jan`, `19:00`. A
 * zone this runtime does not know reads in the viewer's.
 */
export function nightTime(startsAt: string, timeZone?: string): NightTime {
  const format = (zone?: string) =>
    // en-US only for its three-letter month names (en-GB writes "Sept"); the order here is our own.
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
  let formatter: Intl.DateTimeFormat
  try {
    formatter = format(timeZone)
  } catch {
    formatter = format()
  }
  const parts = formatter.formatToParts(new Date(startsAt))
  const part = (type: string) => parts.find(candidate => candidate.type === type)?.value ?? ''
  const [weekday, day, month] = [part('weekday'), part('day'), part('month')]
  return { weekday, day, month, time: `${part('hour')}:${part('minute')}`, date: `${weekday} ${day} ${month}` }
}
