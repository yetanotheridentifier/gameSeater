/**
 * The plain text an organiser shares for a published plan (FR-TP-6): the night, each table with who is
 * teaching, and a link to the whole plan. It is built from the plan as members see it, so it holds
 * nothing a member does not: no rank, pick, score or warning but a table with no teacher, and nobody
 * without a seat is named.
 */
import { nightTime } from './nights.ts'
import type { PublishedTable } from './plans.ts'

export type PlanExportNight = {
  groupName: string
  /** ISO start time; written in the viewer's time zone. */
  startsAt: string
  location: string
  /** Where members open the plan, from `nightLink`. */
  link: string
}

/** What members read at a table with nobody teaching. */
export const NO_TEACHER = 'No teacher: someone will need to learn the rules first'

const FORMER_PLAYER = 'Former player'

/**
 * `updated` puts "Updated plan" first, for a plan that replaces one members already had; the whole plan
 * follows, not only what changed. `timeZone` is the viewer's, left out to use this device's.
 */
export function planExportText(
  { groupName, startsAt, location, link }: PlanExportNight,
  tables: readonly PublishedTable[],
  updated: boolean,
  timeZone?: string,
): string {
  const { date, time } = nightTime(startsAt, timeZone)
  const name = ({ displayName, maybe, teaching }: PublishedTable['players'][number]) =>
    `${displayName ?? FORMER_PLAYER}${teaching ? ' (teaching)' : maybe ? ' (if coming)' : ''}`
  return [
    ...(updated ? ['Updated plan'] : []),
    `${groupName} · ${date}, ${time}`,
    location,
    ...tables.flatMap(({ number, gameName, players }) => [
      '',
      `Table ${number}: ${gameName}`,
      ...(players.some(({ teaching }) => teaching) ? [] : [NO_TEACHER]),
      players.map(name).join(', '),
    ]),
    '',
    `Full plan: ${link}`,
  ].join('\n')
}
