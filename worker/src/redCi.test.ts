import { expect, test } from 'vitest'

// Throwaway probe: this PR must not be mergeable while this test fails.
test('deliberately fails to prove red CI blocks merge', () => {
  expect(1).toBe(2)
})
