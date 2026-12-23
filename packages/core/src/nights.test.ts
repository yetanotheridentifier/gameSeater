import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { API_LIMITS } from './limits.ts'
import {
  createNightBodySchema,
  locationSchema,
  NIGHT_LIMITS,
  nightIsPast,
  nightLink,
  nightListQuerySchema,
  nightTime,
  parseNightPath,
  purgeCutoff,
  startsAtSchema,
  timeZoneSchema,
  updateNightBodySchema,
} from './nights.ts'

const NIGHT_ID = '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b'

describe('nightIsPast', () => {
  const past = (startsAt: string, timeZone: string, now: number) => nightIsPast({ startsAt, timeZone }, new Date(now))

  it.each([
    ['an evening', 'Europe/London', '2027-01-07T19:00:00.000Z', '2027-01-08T00:00:00.000Z'],
    ['an evening in summer time', 'Europe/London', '2027-07-01T18:00:00.000Z', '2027-07-01T23:00:00.000Z'],
    ['a start at 00:00', 'Europe/London', '2027-01-07T00:00:00.000Z', '2027-01-08T00:00:00.000Z'],
    ['a start at 23:59', 'Europe/London', '2027-01-07T23:59:00.000Z', '2027-01-08T00:00:00.000Z'],
    ['all of a 23-hour day', 'Europe/London', '2027-03-28T00:00:00.000Z', '2027-03-28T23:00:00.000Z'],
    ['all of a 25-hour day', 'Europe/London', '2027-10-30T23:00:00.000Z', '2027-11-01T00:00:00.000Z'],
    ['14 hours ahead of UTC', 'Pacific/Kiritimati', '2027-01-07T05:00:00.000Z', '2027-01-07T10:00:00.000Z'],
    ['11 hours behind UTC', 'Pacific/Pago_Pago', '2027-01-08T06:00:00.000Z', '2027-01-08T11:00:00.000Z'],
    // Clocks go from 23:59 straight to 01:00, so the next day has no midnight.
    ['a day followed by no midnight', 'Africa/Cairo', '2027-04-29T17:00:00.000Z', '2027-04-29T22:00:00.000Z'],
    // Clocks go back at 24:00, so 23:00 to 23:59 happens twice before the day ends.
    ['a day whose last hour repeats', 'America/Santiago', '2027-04-03T22:00:00.000Z', '2027-04-04T04:00:00.000Z'],
    // Samoa skipped 30 December 2011 altogether.
    ['a day followed by one that never was', 'Pacific/Apia', '2011-12-30T05:00:00.000Z', '2011-12-30T10:00:00.000Z'],
    // The server may not know a zone the organiser's device does.
    ['an unknown zone, read as UTC', 'Mars/Olympus_Mons', '2027-01-07T19:00:00.000Z', '2027-01-08T00:00:00.000Z'],
  ])('keeps a night upcoming to the end of its day: %s', (_case, timeZone, startsAt, becomesPast) => {
    expect(past(startsAt, timeZone, Date.parse(startsAt))).toBe(false)
    expect(past(startsAt, timeZone, Date.parse(becomesPast) - 1)).toBe(false)
    expect(past(startsAt, timeZone, Date.parse(becomesPast))).toBe(true)
  })

  it('goes by the day where the night is, not where it is viewed', () => {
    const startsAt = '2027-01-07T19:00:00.000Z'
    expect(nightTime(startsAt, 'Asia/Tokyo').date).toBe('Fri 8 Jan')
    // Midnight has passed in Tokyo, but not in London, where the night is.
    expect(past(startsAt, 'Europe/London', Date.parse('2027-01-07T20:00:00.000Z'))).toBe(false)
    // Midnight has passed in London, but it is still 7 January in New York.
    expect(past(startsAt, 'Europe/London', Date.parse('2027-01-08T00:30:00.000Z'))).toBe(true)
  })

  it('is never past before it starts, always past after the longest day, and never upcoming again', () => {
    const zones = ['Europe/London', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Africa/Cairo', 'America/Santiago', 'Australia/Lord_Howe']
    const longest = NIGHT_LIMITS.longestDayHours * 3_600_000
    const start = fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2036, 0, 1) })
    const wait = fc.integer({ min: 0, max: longest })
    fc.assert(
      fc.property(fc.constantFrom(...zones), start, wait, wait, (timeZone, at, one, other) => {
        const startsAt = new Date(at).toISOString()
        const [sooner, later] = [Math.min(one, other), Math.max(one, other)]
        expect(past(startsAt, timeZone, at - sooner)).toBe(false)
        expect(past(startsAt, timeZone, at + longest)).toBe(true)
        if (past(startsAt, timeZone, at + sooner)) expect(past(startsAt, timeZone, at + later)).toBe(true)
        // Even without the shortcut for old nights, no day in use comes near the longest allowed for.
        expect(past(startsAt, timeZone, at + 26 * 3_600_000)).toBe(true)
      }),
    )
  })
})

describe('purgeCutoff', () => {
  /** Whether a night that started at `startsAt` is due at `now`. */
  const due = (startsAt: string, now: string) => startsAt <= purgeCutoff(new Date(now))

  it('makes a night due exactly 3 calendar months after it starts, and not a millisecond sooner', () => {
    expect(purgeCutoff(new Date('2027-04-08T19:00:00.000Z'))).toBe('2027-01-08T19:00:00.000Z')
    expect(due('2027-01-08T19:00:00.000Z', '2027-04-08T18:59:59.999Z')).toBe(false)
    expect(due('2027-01-08T19:00:00.000Z', '2027-04-08T19:00:00.000Z')).toBe(true)
  })

  it('crosses the year end', () => {
    expect(purgeCutoff(new Date('2027-02-14T03:00:00.000Z'))).toBe('2026-11-14T03:00:00.000Z')
  })

  it.each([
    // The day does not exist three months on, so the night goes as the next month begins.
    ['2026-11-30T19:00:00.000Z', '2027-02-28T23:59:59.999Z', '2027-03-01T00:00:00.000Z'],
    ['2026-11-29T19:00:00.000Z', '2027-02-28T23:59:59.999Z', '2027-03-01T00:00:00.000Z'],
    ['2027-01-31T19:00:00.000Z', '2027-04-30T23:59:59.999Z', '2027-05-01T00:00:00.000Z'],
    ['2027-03-31T19:00:00.000Z', '2027-06-30T23:59:59.999Z', '2027-07-01T00:00:00.000Z'],
    // A leap year has a 29 February, so 29 November is an ordinary day.
    ['2027-11-29T19:00:00.000Z', '2028-02-29T18:59:59.999Z', '2028-02-29T19:00:00.000Z'],
    ['2027-11-30T19:00:00.000Z', '2028-02-29T23:59:59.999Z', '2028-03-01T00:00:00.000Z'],
    // Month ends that do exist three months on.
    ['2027-02-28T19:00:00.000Z', '2027-05-28T18:59:59.999Z', '2027-05-28T19:00:00.000Z'],
    ['2027-07-31T19:00:00.000Z', '2027-10-31T18:59:59.999Z', '2027-10-31T19:00:00.000Z'],
  ])('keeps a night of %s until %s and has it due at %s', (startsAt, last, first) => {
    expect(due(startsAt, last)).toBe(false)
    expect(due(startsAt, first)).toBe(true)
  })

  it('has the last nights of a short February due on each longer day of May', () => {
    expect(due('2027-02-28T23:30:00.000Z', '2027-05-29T03:00:00.000Z')).toBe(true)
    expect(due('2027-03-01T00:00:00.000Z', '2027-05-31T23:59:59.999Z')).toBe(false)
  })

  it('never goes backwards as time passes, and is always between 89 and 92 days before', () => {
    const time = fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2040, 0, 1) })
    fc.assert(
      fc.property(time, fc.integer({ min: 0, max: 40 * 86_400_000 }), (at, later) => {
        const cutoff = purgeCutoff(new Date(at))
        expect(purgeCutoff(new Date(at + later)) >= cutoff).toBe(true)
        const days = (at - Date.parse(cutoff)) / 86_400_000
        expect(days).toBeGreaterThanOrEqual(89)
        expect(days).toBeLessThan(93)
      }),
    )
  })
})

describe('startsAtSchema', () => {
  it('takes UTC with milliseconds, the form Date.toISOString writes', () => {
    const at = new Date(Date.UTC(2027, 0, 7, 19)).toISOString()
    expect(startsAtSchema.parse(at)).toBe('2027-01-07T19:00:00.000Z')
  })

  it.each([
    ['2027-01-07T19:00:00Z'],
    ['2027-01-07T19:00:00.000+01:00'],
    ['2027-01-07'],
    ['2027-02-30T19:00:00.000Z'],
    ['2027-01-07T25:00:00.000Z'],
    ['+012027-01-07T19:00:00.000Z'],
    [''],
    [1799348400000],
  ])('refuses %j', value => {
    expect(startsAtSchema.safeParse(value).success).toBe(false)
  })
})

describe('locationSchema', () => {
  it.each([
    ['  The   Dice Box ', 'The Dice Box'],
    ["Jim's", "Jim's"],
    ['The Cardboard Café (upstairs), No. 5 & Bar #2', 'The Cardboard Café (upstairs), No. 5 & Bar #2'],
  ])('tidies and keeps %j', (typed, kept) => {
    expect(locationSchema.parse(typed)).toBe(kept)
  })

  it.each([[''], ['   '], ['<script>alert(1)</script>'], ['The Dice Box 🎲'], ['a\nb'], ['a\u202eb'], [7]])(
    'refuses %j',
    value => {
      expect(locationSchema.safeParse(value).success).toBe(false)
    },
  )

  it('is capped at the shared text field length', () => {
    expect(locationSchema.safeParse('x'.repeat(API_LIMITS.textFieldMax)).success).toBe(true)
    expect(locationSchema.safeParse('x'.repeat(API_LIMITS.textFieldMax + 1)).success).toBe(false)
  })

  it('never throws, and what it accepts it accepts again unchanged', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 250 }), text => {
        const first = locationSchema.safeParse(text)
        if (first.success) expect(locationSchema.parse(first.data)).toBe(first.data)
      }),
    )
  })
})

describe('timeZoneSchema', () => {
  it.each([['Europe/London'], ['America/Argentina/Buenos_Aires'], ['Etc/GMT+5'], ['UTC']])('accepts %s', zone => {
    expect(timeZoneSchema.parse(zone)).toBe(zone)
  })

  it.each([[''], ['Europe London'], ['<b>'], ['x'.repeat(65)]])('refuses %j', zone => {
    expect(timeZoneSchema.safeParse(zone).success).toBe(false)
  })
})

describe('request bodies', () => {
  const body = { id: NIGHT_ID, startsAt: '2027-01-07T19:00:00.000Z', timeZone: 'Europe/London', location: 'The Dice Box' }

  it('creating takes the four fields and nothing else', () => {
    expect(createNightBodySchema.parse(body)).toEqual(body)
    expect(createNightBodySchema.safeParse({ ...body, organiserId: NIGHT_ID }).success).toBe(false)
    expect(createNightBodySchema.safeParse({ ...body, location: undefined }).success).toBe(false)
  })

  it('updating is an edit or a cancellation, never both', () => {
    const edit = { startsAt: body.startsAt, location: body.location }
    expect(updateNightBodySchema.parse(edit)).toEqual(edit)
    expect(updateNightBodySchema.parse({ cancel: true })).toEqual({ cancel: true })
    for (const locked of [true, false]) expect(updateNightBodySchema.parse({ locked })).toEqual({ locked })
    for (const bad of [{ ...edit, locked: true }, { locked: 'yes' }, { ...edit, cancel: true }, { cancel: false }, { location: 'Here', cancel: true }, { status: 'open' }, {}]) {
      expect(updateNightBodySchema.safeParse(bad).success).toBe(false)
    }
  })

  it('the list query is from=now, to=now or nothing', () => {
    expect(nightListQuerySchema.parse({})).toBe('upcoming')
    expect(nightListQuerySchema.parse({ from: 'now' })).toBe('upcoming')
    expect(nightListQuerySchema.parse({ to: 'now' })).toBe('past')
    for (const bad of [{ from: 'now', to: 'now' }, { from: '2026-01-01' }, { page: '2' }]) {
      expect(nightListQuerySchema.safeParse(bad).success).toBe(false)
    }
  })
})

describe('the share link', () => {
  it('is /n/ and the night ID, and reads back', () => {
    expect(nightLink('https://gameseater.pages.dev', NIGHT_ID)).toBe(`https://gameseater.pages.dev/n/${NIGHT_ID}`)
    expect(parseNightPath(`/n/${NIGHT_ID}`)).toBe(NIGHT_ID)
    expect(parseNightPath(`/n/${NIGHT_ID}/`)).toBe(NIGHT_ID)
  })

  it('tells a night link with a bad ID from a page that is not a night link', () => {
    expect(parseNightPath('/n/not-an-id')).toBe('invalid')
    expect(parseNightPath('/n/')).toBe('invalid')
    expect(parseNightPath('/')).toBeNull()
    expect(parseNightPath('/join')).toBeNull()
  })
})

describe('nightTime', () => {
  it('gives the day and 24-hour time in the viewer’s zone', () => {
    expect(nightTime('2027-01-07T19:00:00.000Z', 'Europe/London')).toEqual({
      weekday: 'Thu',
      day: '7',
      month: 'Jan',
      time: '19:00',
      date: 'Thu 7 Jan',
    })
  })

  it('moves with the zone, over midnight and summer time', () => {
    expect(nightTime('2027-01-07T19:00:00.000Z', 'Asia/Tokyo')).toMatchObject({ date: 'Fri 8 Jan', time: '04:00' })
    expect(nightTime('2027-07-01T23:00:00.000Z', 'Europe/London')).toMatchObject({ date: 'Fri 2 Jul', time: '00:00' })
  })
})
