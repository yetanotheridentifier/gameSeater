import { nightTime, playerRange, type NightDetail, type NightSummary, type NightTime, type Suggestion } from '@gameseater/core'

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
