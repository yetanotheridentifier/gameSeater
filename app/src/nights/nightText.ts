import {
  nightTime,
  playerRange,
  type DateOptionView,
  type NightDetail,
  type NightSummary,
  type NightTime,
  type Suggestion,
} from '@gameseater/core'

/**
 * When a night is, as `nightTime` writes it. A night still finding a date has no start (FR-DP-8), so it
 * reads "Find a date" with no day or time.
 */
export function nightWhen({ startsAt }: Pick<NightSummary, 'startsAt'>): NightTime {
  return startsAt === null ? { weekday: '', day: '', month: '', time: '', date: 'Find a date' } : nightTime(startsAt)
}

/** How many a game takes: "3–4 players", or "2 players" when min and max are the same. */
export function playersText(game: Suggestion): string {
  const { min, max } = playerRange(game)
  return `${min === max ? min : `${min}–${max}`} players`
}

/** How many said Yes and Maybe. */
export function comingCounts({ attendees }: NightDetail): { yes: number; maybe: number } {
  const yes = attendees.filter(({ attendance }) => attendance === 'yes').length
  return { yes, maybe: attendees.length - yes }
}

/**
 * One date option as a line: "Thu 8 Jan · 19:00". A poll's dates are written in the night's zone, its
 * `timeZone`, whoever reads them.
 */
export function optionText(startsAt: string, timeZone?: string): string {
  const { date, time } = nightTime(startsAt, timeZone)
  return `${date} · ${time}`
}

/** The same, as a label that reads aloud: "Thu 8 Jan, 19:00". */
export function optionLabel(startsAt: string, timeZone?: string): string {
  const { date, time } = nightTime(startsAt, timeZone)
  return `${date}, ${time}`
}

/**
 * What the group has said of a date (FR-DP-4): "5 yes · 2 maybe · 3 best", and "· 2 can host" while the
 * poll takes I can host (FR-DP-10).
 */
export function tallyText({ yes, maybe, best, hosts }: Pick<DateOptionView, 'yes' | 'maybe' | 'best' | 'hosts'>): string {
  const said = `${yes} yes · ${maybe} maybe · ${best} best`
  return hosts === undefined ? said : `${said} · ${hosts} can host`
}

/** Whether the night is still finding its date (FR-DP-1 to 9). */
export const findingDate = ({ status }: Pick<NightSummary, 'status'>): boolean => status === 'finding_date'

/**
 * Whether the player may rank games on this night while it finds a date: they have said Yes or Maybe to at
 * least one date (FR-DP-3). Always true once it has a date, where attendance decides instead.
 */
export function mayRank(night: Pick<NightDetail, 'status' | 'dateOptions'>): boolean {
  return !findingDate(night) || night.dateOptions.some(({ myAnswer }) => myAnswer === 'yes' || myAnswer === 'maybe')
}
