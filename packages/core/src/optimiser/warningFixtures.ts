/**
 * Hand-built inputs that need the softened re-solve, or that carry warnings without it, each with the
 * whole two-stage result: stage 1's plan, the Maybe seating and the warnings. Test-only: not exported
 * from the package.
 *
 * When no plan meets the hard rules, stage 1 breaks them as little as possible: first the fewest seats
 * outside a table's range (the warning that blocks publishing), then the fewest tables without a
 * teacher, then the spec objective, then the tie-break rule. Arithmetic reads "rank sum + λ ·
 * deviation + M · unranked seats", weights the spec defaults (λ = 1.5, M = 100). docs/optimiser.md
 * lists the readings these pin.
 */
import { game, maybe, yes } from './fixtures.ts'
import type { MaybePlan, OptimiserInput, Plan, TwoStageResult, Warning } from './types.ts'

export interface WarningFixture {
  name: string
  input: OptimiserInput
  expected: TwoStageResult
}

function tables(seating: Record<string, string[]>) {
  return Object.entries(seating).map(([gameId, playerIds]) => ({ gameId, playerIds }))
}

function result(
  stage1: Record<string, string[]>,
  [rankSum, deviation, unrankedSeats, total]: [number, number, number, number],
  maybes: Record<string, string[]>,
  unseated: string[],
  maybeRankSum: number,
  warnings: Warning[],
): TwoStageResult {
  const plan: Plan = { tables: tables(stage1), score: { rankSum, deviation, unrankedSeats, total } }
  const maybePlan: MaybePlan = { tables: tables(maybes), unseated, rankSum: maybeRankSum }
  return { status: 'optimal', plan, maybes: maybePlan, warnings }
}

export const warningFixtures: WarningFixture[] = [
  {
    // Meets every rule: x{a,b}, m at x as well (room 3 - 2 = 1). Ranks 2, deviation 0. Total 2.
    name: 'a plan that meets every rule has no warnings',
    input: { games: [game('x', 0, 2, 2, 3)], players: [yes('a', 'x*'), yes('b', 'x'), maybe('m', 'x')] },
    expected: result({ x: ['a', 'b'] }, [2, 0, 0, 2], { x: ['m'] }, [], 1, []),
  },
  {
    // Nobody teaches x, the only game. Softened: x runs without a teacher. x{a,b}: ranks 2,
    // deviation 0. Total 2. x is at its maximum of 2, so the Maybe m has no seat.
    name: 'no teacher for the only game, and a Maybe with no seat',
    input: { games: [game('x', 0, 2, 2, 2)], players: [yes('a', 'x'), yes('b', 'x'), maybe('m', 'x')] },
    expected: result({ x: ['a', 'b'] }, [2, 0, 0, 2], {}, ['m'], 0, [
      { type: 'no-teacher', gameId: 'x' },
      { type: 'maybe-unseated', playerId: 'm' },
    ]),
  },
  {
    // One Yes player cannot reach x's minimum of 2. Softened: a sits at x alone. Rank 1, deviation
    // |1 - 2| = 1. Total 2.5. The Maybe m takes a seat at x (room 3 - 1 = 2), but a minimum counts
    // Yes players only, so x is still one confirmed player short: "Only 1 confirmed player, min 2".
    name: 'below the minimum: a Maybe does not count towards it',
    input: { games: [game('x', 0, 2, 2, 3)], players: [yes('a', 'x*'), maybe('m', 'x')] },
    expected: result({ x: ['a'] }, [1, 1, 0, 2.5], { x: ['m'] }, [], 1, [
      { type: 'off-count', gameId: 'x', side: 'below-min', confirmed: 1, min: 2 },
    ]),
  },
  {
    // Five Yes players, one game of 3 to 4, so the hard rules have no plan. Softened: all five at x,
    // one over. Ranks 5, deviation |5 - 4| = 1. Total 5 + 1.5 = 6.5. x is over its maximum, so it
    // has no room for the Maybe m.
    name: 'above the maximum: too many players for the only table',
    input: {
      games: [game('x', 0, 4, 3, 4)],
      players: [yes('a', 'x*'), yes('b', 'x'), yes('c', 'x'), yes('d', 'x'), yes('e', 'x'), maybe('m', 'x')],
    },
    expected: result({ x: ['a', 'b', 'c', 'd', 'e'] }, [5, 1, 0, 6.5], {}, ['m'], 0, [
      { type: 'off-count', gameId: 'x', side: 'above-max', seated: 5, max: 4 },
      { type: 'maybe-unseated', playerId: 'm' },
    ]),
  },
  {
    // x and y hold exactly 3 each; only a can teach, and only x. Six players: either all six at x
    // (3 seats over x's maximum) or 3 and 3 with y untaught. A seat outside a table's range blocks
    // publishing and a missing teacher does not, so the plan keeps every table in range and leaves y
    // without a teacher. a stays at x (otherwise both tables lack a teacher). Every 3-3 split with a
    // at x scores ranks 3 · 1 + 3 · 2 = 9, deviation 0; the tie-break gives x to a, b and c.
    name: 'a table outside its range is worse than a table with no teacher',
    input: {
      games: [game('x', 0, 3, 3, 3), game('y', 1, 3, 3, 3)],
      players: [yes('a', 'x*', 'y'), ...['b', 'c', 'd', 'e', 'f'].map((id) => yes(id, 'x', 'y'))],
    },
    expected: result({ x: ['a', 'b', 'c'], y: ['d', 'e', 'f'] }, [9, 0, 0, 9], {}, [], 0, [
      { type: 'no-teacher', gameId: 'y' },
    ]),
  },
  {
    // x and y hold exactly 2 each; only a teaches, and only x. Three players cannot fill tables of
    // exactly 2, so one seat is off whatever happens. Of the plans one seat off, only all three at x
    // has a teacher at every table: rank 1 (a), b and c unranked, deviation |3 - 2| = 1. Total
    // 1 + 1.5 + 200 = 202.5. The penalty for a missing teacher is above any objective, M included,
    // so y{a,b,c} (ranks 2 + 1 + 1 = 4, deviation 1, total 5.5, but y has no teacher) loses.
    name: 'a teacher at every table outweighs unranked seats',
    input: {
      games: [game('x', 0, 2, 2, 2), game('y', 1, 2, 2, 2)],
      players: [yes('a', 'x*', 'y'), yes('b', 'y'), yes('c', 'y')],
    },
    expected: result({ x: ['a', 'b', 'c'] }, [1, 1, 2, 202.5], {}, [], 0, [
      { type: 'off-count', gameId: 'x', side: 'above-max', seated: 3, max: 2 },
      { type: 'unranked-seat', gameId: 'x', playerId: 'b' },
      { type: 'unranked-seat', gameId: 'x', playerId: 'c' },
    ]),
  },
  {
    // The hard rules have a plan: all four at x (max 4, a teaches). y has no teacher and never runs.
    // Ranks 1 (a), three unranked seats, deviation |4 - 2| = 2. Total 1 + 3 + 300 = 304. An unranked
    // seat is part of the objective (M), not a rule to soften, so this is not a softened plan.
    name: 'unranked seats are warnings, not a reason to soften',
    input: {
      games: [game('x', 0, 2, 2, 4), game('y', 1, 2, 2, 2)],
      players: [yes('a', 'x*'), yes('b', 'y'), yes('c', 'y'), yes('d', 'y')],
    },
    expected: result({ x: ['a', 'b', 'c', 'd'] }, [1, 2, 3, 304], {}, [], 0, [
      { type: 'unranked-seat', gameId: 'x', playerId: 'b' },
      { type: 'unranked-seat', gameId: 'x', playerId: 'c' },
      { type: 'unranked-seat', gameId: 'x', playerId: 'd' },
    ]),
  },
  {
    // Yes players and no game: the one input with no plan at all.
    name: 'no games at all',
    input: { games: [], players: [yes('a'), maybe('m')] },
    expected: { status: 'no-games' },
  },
]
