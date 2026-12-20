import { createHighsSolver, createHighsStage2Solver, highsSolver, highsStage2Solver } from './highsSolver.ts'
import { ORACLE_SHAPE, solverContract } from './solverContract.ts'
import { STAGE2_ORACLE_SHAPE, stage2Contract } from './stage2Contract.ts'

// The solver as shipped. Its properties run 100 inputs of up to 16 Yes players through HiGHS, which
// takes a few seconds per property, hence the timeout.
solverContract('HiGHS', highsSolver, {
  shape: { maxYesPlayers: 16, maxDecoyGames: 4, maxMaybePlayers: 3 },
  numRuns: 100,
  compareWithOracle: true,
  expectFail: false,
  timeoutMs: 60_000,
})

// The tie-break fixes several players per pass, so on small inputs one pass often covers everyone.
// Capped at two players a pass, the passes cross many block boundaries, and the oracle comparison
// checks the plan is still the tie-break one.
solverContract('HiGHS, two players per tie-break pass', createHighsSolver({ maxPlayersPerPass: 2 }), {
  shape: ORACLE_SHAPE,
  numRuns: 50,
  compareWithOracle: true,
  expectFail: false,
  timeoutMs: 60_000,
})

// Stage 2 as shipped, over HiGHS stage 1 plans, on inputs of up to 8 Maybes, and checked against the
// stage 2 oracle on inputs it can enumerate.
stage2Contract('HiGHS', highsSolver, highsStage2Solver, {
  shape: { maxYesPlayers: 16, maxDecoyGames: 4, maxMaybePlayers: 8 },
  numRuns: 100,
  compareWithOracle: true,
  timeoutMs: 60_000,
})

// Capped at two Maybes a tie-break pass, so the passes cross block boundaries on small inputs.
stage2Contract('HiGHS, two Maybes per tie-break pass', highsSolver, createHighsStage2Solver({ maxPlayersPerPass: 2 }), {
  shape: STAGE2_ORACLE_SHAPE,
  numRuns: 50,
  compareWithOracle: true,
  timeoutMs: 60_000,
})
