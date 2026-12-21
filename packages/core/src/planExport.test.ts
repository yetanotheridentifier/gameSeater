import { describe, expect, it } from 'vitest'
import { planExportText, type PlanExportNight } from './planExport.ts'
import type { PublishedTable } from './plans.ts'

/** The plain text an organiser shares (FR-TP-6), in the shape docs/design/screens/states/Share*.html show. */

const LINK = 'https://gameseater.pages.dev/n/00000000-0000-4000-8000-000000000201'

const seat = (displayName: string | null, marks: Partial<PublishedTable['players'][number]> = {}) => ({
  displayName,
  you: false,
  maybe: false,
  teaching: false,
  ...marks,
})
const at = (number: number, gameName: string, ...players: PublishedTable['players']): PublishedTable => ({
  number,
  gameName,
  preferredPlayers: 4,
  yours: false,
  players,
})
const night = (overrides: Partial<PlanExportNight> = {}): PlanExportNight => ({
  groupName: 'Thursday Games',
  // 19:00 in London in January.
  startsAt: '2027-01-07T19:00:00.000Z',
  location: 'The Dice Box',
  link: LINK,
  ...overrides,
})
const lines = (...rows: string[]) => rows.join('\n')

describe('planExportText', () => {
  it('writes the night, each table with who teaches, and the link', () => {
    const tables = [
      at(1, 'Brass: Birmingham', seat('Jim B', { teaching: true }), seat('Sam K'), seat('Alex P'), seat('Priya R')),
      at(2, 'Cascadia', seat('Chris T', { teaching: true }), seat('Dan W')),
    ]
    expect(planExportText(night(), tables, [], false, 'Europe/London')).toBe(
      lines(
        'Thursday Games · Thu 7 Jan, 19:00',
        'The Dice Box',
        '',
        'Table 1: Brass: Birmingham',
        'Jim B (teaching), Sam K, Alex P, Priya R',
        '',
        'Table 2: Cascadia',
        'Chris T (teaching), Dan W',
        '',
        `Full plan: ${LINK}`,
      ),
    )
  })

  it('marks a table with no teacher, in the words members see', () => {
    const tables = [
      at(1, 'Brass: Birmingham', seat('Jim B', { teaching: true }), seat('Sam K')),
      at(2, 'Cascadia', seat('Priya R'), seat('Dan W'), seat('Ellie M', { maybe: true })),
    ]
    expect(planExportText(night(), tables, [], false, 'Europe/London')).toBe(
      lines(
        'Thursday Games · Thu 7 Jan, 19:00',
        'The Dice Box',
        '',
        'Table 1: Brass: Birmingham',
        'Jim B (teaching), Sam K',
        '',
        'Table 2: Cascadia',
        'No teacher: someone will need to learn the rules first',
        'Priya R, Dan W, Ellie M (if coming)',
        '',
        `Full plan: ${LINK}`,
      ),
    )
  })

  it('marks Maybes "(if coming)"', () => {
    const tables = [at(1, 'Heat', seat('Sam K', { teaching: true }), seat('Ellie M', { maybe: true }), seat('Fran O', { maybe: true }))]
    expect(planExportText(night(), tables, [], false, 'Europe/London').split('\n')[4]).toBe(
      'Sam K (teaching), Ellie M (if coming), Fran O (if coming)',
    )
  })

  it('names who has no seat between the tables and the link, a Maybe "(if coming)"', () => {
    const tables = [
      at(1, 'Brass: Birmingham', seat('Jim B', { teaching: true }), seat('Sam K')),
      at(2, 'Cascadia', seat('Chris T', { teaching: true }), seat('Ellie M', { maybe: true })),
    ]
    const notSeated = [
      { displayName: 'Dan W', maybe: false },
      { displayName: 'Fran O', maybe: true },
    ]
    expect(planExportText(night(), tables, notSeated, false, 'Europe/London')).toBe(
      lines(
        'Thursday Games · Thu 7 Jan, 19:00',
        'The Dice Box',
        '',
        'Table 1: Brass: Birmingham',
        'Jim B (teaching), Sam K',
        '',
        'Table 2: Cascadia',
        'Chris T (teaching), Ellie M (if coming)',
        '',
        'Not seated: Dan W, Fran O (if coming)',
        '',
        `Full plan: ${LINK}`,
      ),
    )
  })

  it('starts "Updated plan" when the plan replaces one members had, and repeats the whole plan', () => {
    const tables = [at(1, 'Heat', seat('Sam K', { teaching: true }), seat('Dan W'))]
    expect(planExportText(night(), tables, [], true,'Europe/London')).toBe(
      lines(
        'Updated plan',
        'Thursday Games · Thu 7 Jan, 19:00',
        'The Dice Box',
        '',
        'Table 1: Heat',
        'Sam K (teaching), Dan W',
        '',
        `Full plan: ${LINK}`,
      ),
    )
  })

  it('calls someone who has left "Former player"', () => {
    const tables = [at(1, 'Heat', seat('Sam K', { teaching: true }), seat(null), seat(null, { maybe: true }))]
    expect(planExportText(night(), tables, [], false, 'Europe/London').split('\n')[4]).toBe(
      'Sam K (teaching), Former player, Former player (if coming)',
    )
  })

  it('keeps long and non-Latin names whole, on one line each, without a stray mark', () => {
    const long = 'Twilight Imperium: Fourth Edition with the Prophecy of Kings expansion and every promo'
    const tables = [
      at(1, long, seat('Zoë Ångström', { teaching: true }), seat('李小龍'), seat('Ольга Петрова', { maybe: true })),
      at(2, 'カタン', seat('محمد')),
    ]
    const text = planExportText(night({ location: 'Café Ünïcode, 東京' }), tables, [], false, 'Europe/London')
    expect(text).toBe(
      lines(
        'Thursday Games · Thu 7 Jan, 19:00',
        'Café Ünïcode, 東京',
        '',
        `Table 1: ${long}`,
        'Zoë Ångström (teaching), 李小龍, Ольга Петрова (if coming)',
        '',
        'Table 2: カタン',
        'No teacher: someone will need to learn the rules first',
        'محمد',
        '',
        `Full plan: ${LINK}`,
      ),
    )
  })

  it('writes the time in 24 hours in the zone it is given, and the date with it', () => {
    const tables = [at(1, 'Heat', seat('Sam K', { teaching: true }))]
    const first = (startsAt: string, zone: string) => planExportText(night({ startsAt }), tables, [], false, zone).split('\n')[0]
    expect(first('2027-01-07T19:00:00.000Z', 'Asia/Tokyo')).toBe('Thursday Games · Fri 8 Jan, 04:00')
    expect(first('2027-07-01T23:30:00.000Z', 'Europe/London')).toBe('Thursday Games · Fri 2 Jul, 00:30')
    expect(first('2027-01-07T19:00:00.000Z', 'America/New_York')).toBe('Thursday Games · Thu 7 Jan, 14:00')
  })

  it('is the viewer’s own zone when none is given', () => {
    const tables = [at(1, 'Heat', seat('Sam K', { teaching: true }))]
    const { timeZone } = new Intl.DateTimeFormat().resolvedOptions()
    expect(planExportText(night(), tables, [], false)).toBe(planExportText(night(), tables, [], false, timeZone))
  })

  it('says nothing of ranks, picks, scores, or warnings but no teacher, and has no "Not seated" line when everyone has a seat', () => {
    const tables = [at(1, 'Heat', seat('Sam K', { teaching: true }), seat('Dan W', { you: true }))]
    const text = planExportText(night(), tables, [], false, 'Europe/London')
    expect(text).not.toMatch(/1st|2nd|choice|rank|score|warning|not seated|no seat|You\b/i)
  })
})
