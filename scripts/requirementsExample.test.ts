import { readFileSync } from 'node:fs'
import { planExportText } from '@gameseater/core'
import { describe, expect, it } from 'vitest'

/** The example export in docs/requirements.md is the text the app produces, so the two cannot drift apart. */
const requirements = readFileSync(new URL('../docs/requirements.md', import.meta.url), 'utf8')

const seat = (displayName: string, marks: { maybe?: boolean; teaching?: boolean } = {}) => ({
  displayName,
  you: false,
  maybe: false,
  teaching: false,
  ...marks,
})

describe('the example export in the requirements', () => {
  it('is what the app shares for the same plan', () => {
    const text = planExportText(
      {
        groupName: 'Thursday Games',
        startsAt: '2027-01-07T19:00:00.000Z',
        location: 'The Dice Box',
        link: 'https://gameseater.pages.dev/n/00000000-0000-4000-8000-000000000201',
      },
      [
        { number: 1, preferredPlayers: 4, yours: false, gameName: 'Brass: Birmingham', players: [seat('Jim B', { teaching: true }), seat('Sam K')] },
        { number: 2, preferredPlayers: 3, yours: false, gameName: 'Cascadia', players: [seat('Priya R'), seat('Dan W'), seat('Ellie M', { maybe: true })] },
      ],
      [{ displayName: 'Fran O', maybe: true }],
      true,
      'Europe/London',
    )
    expect(requirements).toContain(`Example export:\n\n\`\`\`\n${text}\n\`\`\`\n`)
  })
})
