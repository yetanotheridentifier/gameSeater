import { createHighsSolver, highsSolver } from './highsSolver.ts'
import { ORACLE_SHAPE, solverContract } from './solverContract.ts'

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
