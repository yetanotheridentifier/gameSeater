import { highsSolver } from './highsSolver.ts'
import { solverContract } from './solverContract.ts'

// Expected-fail while highsSolver is a stub: the same test bodies pass against the brute-force
// oracle (bruteForce.test.ts), so a failure here comes from the stub, not from a fixture. Building
// the solver means setting expectFail to false.
solverContract('HiGHS', highsSolver, {
  shape: { maxYesPlayers: 16, maxDecoyGames: 4, maxMaybePlayers: 3 },
  numRuns: 100,
  compareWithOracle: true,
  expectFail: true,
})
