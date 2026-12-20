/**
 * Hand-built stage 2 fixtures: an input, its stage 1 plan, and the Maybe seating stage 2 must give.
 * Test-only: not exported from the package.
 *
 * Each stage 1 plan is small enough to check by eye, and the brute-force oracle's tests confirm it is
 * the stage 1 optimum. Stage 2 seats as many Maybes as possible, then minimises their rank sum;
 * "room" below is a running table's maximum less the Yes players stage 1 put there. Weights are the
 * spec defaults. docs/optimiser.md lists the readings these fixtures pin.
 */
import { game, maybe, yes } from './fixtures.ts'
import type { MaybePlan, OptimiserInput, Plan } from './types.ts'

export interface Stage2Fixture {
  name: string
  input: OptimiserInput
  stage1: Plan
  expected: MaybePlan
}

function plan(tables: Record<string, string[]>, rankSum: number, deviation: number, total: number): Plan {
  return {
    tables: Object.entries(tables).map(([gameId, playerIds]) => ({ gameId, playerIds })),
    score: { rankSum, deviation, unrankedSeats: 0, total },
  }
}

function maybes(tables: Record<string, string[]>, unseated: string[], rankSum: number): MaybePlan {
  return {
    tables: Object.entries(tables).map(([gameId, playerIds]) => ({ gameId, playerIds })),
    unseated,
    rankSum,
  }
}

/** Two tables of two Yes players: a and b at x, c and d at y, each a first choice. */
const twoTablesOfTwo = [yes('a', 'x*'), yes('b', 'x'), yes('c', 'y*'), yes('d', 'y')]
/** Stage 1 for twoTablesOfTwo with x and y at preferred 2: ranks 1 · 4 = 4; deviation 0. Total 4. */
const twoTablesPlan = plan({ x: ['a', 'b'], y: ['c', 'd'] }, 4, 0, 4)

export const stage2Fixtures: Stage2Fixture[] = [
  {
    // Nobody to seat.
    name: 'no Maybes: nothing to seat',
    input: { games: [game('x', 0, 2, 2, 3)], players: [yes('a', 'x*'), yes('b', 'x')] },
    stage1: plan({ x: ['a', 'b'] }, 2, 0, 2),
    expected: maybes({}, [], 0),
  },
  {
    // Room 1 at x and 1 at y. m ranks y first: rank 1.
    name: 'a Maybe takes their first choice when it has room',
    input: {
      games: [game('x', 0, 2, 2, 3), game('y', 1, 2, 2, 3)],
      players: [...twoTablesOfTwo, maybe('m', 'y', 'x')],
    },
    stage1: twoTablesPlan,
    expected: maybes({ y: ['m'] }, [], 1),
  },
  {
    // x is at its maximum of 2 with Yes players alone, so room 0 at x and 1 at y. m ranks x first,
    // y second: y, rank 2.
    name: 'a full table sends a Maybe to their next choice',
    input: {
      games: [game('x', 0, 2, 2, 2), game('y', 1, 2, 2, 3)],
      players: [...twoTablesOfTwo, maybe('m', 'x', 'y')],
    },
    stage1: twoTablesPlan,
    expected: maybes({ y: ['m'] }, [], 2),
  },
  {
    // z does not run: no Yes player can teach it, and a Maybe who can does not count. m ranked only
    // z, and n ranked nothing, so neither has a valid seat, though x has room 1.
    name: 'a Maybe who ranked no running game is unseated, even one who can teach it',
    input: {
      games: [game('x', 0, 2, 2, 3), game('z', 1, 2, 2, 3)],
      players: [yes('a', 'x*'), yes('b', 'x'), maybe('m', 'z*'), maybe('n')],
    },
    stage1: plan({ x: ['a', 'b'] }, 2, 0, 2),
    expected: maybes({}, ['m', 'n'], 0),
  },
  {
    // Room 1 at x and 1 at y. m ranked only x; n ranked x then y.
    // m at x, n at y seats 2 Maybes, ranks 1 + 2 = 3. n at x seats 1 (m has nowhere else), rank 1.
    // Seating both wins although its rank sum is higher.
    name: 'as many Maybes as possible before the least rank sum',
    input: {
      games: [game('x', 0, 2, 2, 3), game('y', 1, 2, 2, 3)],
      players: [...twoTablesOfTwo, maybe('m', 'x'), maybe('n', 'x', 'y')],
    },
    stage1: twoTablesPlan,
    expected: maybes({ x: ['m'], y: ['n'] }, [], 3),
  },
  {
    // Room 1 at x and 1 at y; z does not run (no teacher, nobody Yes ranked it). m ranks x, y; n
    // ranks x, z, y. m at x, n at y: 1 + 3 = 4. m at y, n at x: 2 + 1 = 3, the least.
    name: 'the least rank sum, not the first come',
    input: {
      games: [game('x', 0, 2, 2, 3), game('y', 1, 2, 2, 3), game('z', 2, 2, 2, 3)],
      players: [...twoTablesOfTwo, maybe('m', 'x', 'y'), maybe('n', 'x', 'z', 'y')],
    },
    stage1: twoTablesPlan,
    expected: maybes({ x: ['n'], y: ['m'] }, [], 3),
  },
  {
    // Room 1 at x. m and n both ranked only x: either one seated is rank 1. The tie-break seats the
    // smaller id, m, and n is unseated.
    name: 'tie-break: the Maybe with the smaller id takes the last seat',
    input: {
      games: [game('x', 0, 2, 2, 3)],
      players: [yes('a', 'x*'), yes('b', 'x'), maybe('n', 'x'), maybe('m', 'x')],
    },
    stage1: plan({ x: ['a', 'b'] }, 2, 0, 2),
    expected: maybes({ x: ['m'] }, ['n'], 1),
  },
  {
    // y was suggested before x, so y comes first in tie-break order despite its id. Room 1 at each.
    // m and n both rank x, then y: m at x, n at y and m at y, n at x both give 1 + 2 = 3. The
    // tie-break gives m, the smaller id, the earlier-created game, y.
    name: 'tie-break: equal rank sums go by creation time, then Maybe id',
    input: {
      games: [game('x', 5, 2, 2, 3), game('y', 1, 2, 2, 3)],
      players: [...twoTablesOfTwo, maybe('n', 'x', 'y'), maybe('m', 'x', 'y')],
    },
    // Tables in tie-break game order: y first.
    stage1: plan({ y: ['c', 'd'], x: ['a', 'b'] }, 4, 0, 4),
    expected: maybes({ y: ['m'], x: ['n'] }, [], 3),
  },
  {
    // Room 2 at x (max 4, two Yes) and 1 at y: 3 seats for 4 Maybes, so 3 seated at best. m, n and o
    // rank x then y; p ranks only x. Only 2 can have rank 1 (x), so the least is 1 + 1 + 2 = 4, and
    // several seatings reach it. In id order m, n, o, p with positions x, y, unseated, the smallest
    // is (x, x, y, unseated). The maximum counts everyone: x ends with 4 players and y with 3.
    name: 'a table fills to its maximum counting Yes and Maybe players',
    input: {
      games: [game('x', 0, 2, 2, 4), game('y', 1, 2, 2, 3)],
      players: [...twoTablesOfTwo, maybe('o', 'x', 'y'), maybe('n', 'x', 'y'), maybe('m', 'x', 'y'), maybe('p', 'x')],
    },
    stage1: twoTablesPlan,
    expected: maybes({ x: ['m', 'n'], y: ['o'] }, ['p'], 4),
  },
]
