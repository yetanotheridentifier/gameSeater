import type { TestProject } from 'vitest/node'
import { liveSiteverifyGate, skipNotice, type LiveSiteverifyGate } from './liveSiteverifyGate.ts'

declare module 'vitest' {
  export interface ProvidedContext {
    liveSiteverify: LiveSiteverifyGate
  }
}

/**
 * Probes Siteverify once per run, in the main Vitest process, so a skip is printed where it is
 * always seen (Vitest hides console output from passing test files) and annotated on the CI run.
 */
export default async function setup(project: TestProject) {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
  const gate = await liveSiteverifyGate(env)
  if (!gate.run) for (const line of skipNotice(gate.reason, env)) console.log(line)
  project.provide('liveSiteverify', gate)
}
