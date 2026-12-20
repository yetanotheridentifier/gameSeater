/**
 * When D1's free daily limit resets (midnight UTC), in the viewer's time zone and 24-hour time
 * (NFR-12): `00:00 tonight` in London in winter, `09:00 tomorrow` in Tokyo at noon. A reset in the
 * small hours of the next day still reads as tonight.
 */
export function resumesAt(now: Date, timeZone?: string): string {
  const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const parts = (date: Date) =>
    Object.fromEntries(format.formatToParts(date).map(part => [part.type, part.value])) as Record<
      'year' | 'month' | 'day' | 'hour' | 'minute',
      string
    >
  const today = parts(now)
  const then = parts(reset)
  const hour = Number(then.hour)
  const sameDay = today.year === then.year && today.month === then.month && today.day === then.day
  const day = sameDay ? (hour >= 18 ? 'tonight' : 'today') : hour < 6 ? 'tonight' : 'tomorrow'
  return `${then.hour}:${then.minute} ${day}`
}
