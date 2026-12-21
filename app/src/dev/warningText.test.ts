import { describe, expect, it } from 'vitest'
import { warningText } from './warningText.ts'

/**
 * The wording follows the designs (docs/design/screens/tables) and, where the spec gives one, the
 * spec's wording. docs/optimiser.md maps each warning to where the designs show it.
 */
describe('warningText', () => {
  it('a table below its minimum, as PlanWarning words it', () => {
    expect(warningText({ type: 'off-count', gameId: 'Cascadia', side: 'below-min', confirmed: 1, min: 2 })).toBe(
      'Cascadia: Only 1 confirmed player, min 2',
    )
    expect(warningText({ type: 'off-count', gameId: 'Cascadia', side: 'below-min', confirmed: 2, min: 3 })).toBe(
      'Cascadia: Only 2 confirmed players, min 3',
    )
  })

  it('a table above its maximum, as PlanWarning words it', () => {
    expect(warningText({ type: 'off-count', gameId: 'Brass', side: 'above-max', seated: 5, max: 4 })).toBe(
      'Brass: 5 players, max 4',
    )
  })

  it('a table with no teacher, as the spec and PlanNoTeacher word it', () => {
    expect(warningText({ type: 'no-teacher', gameId: 'Cascadia' })).toBe('Cascadia has no teacher')
  })

  it('an unranked seat, which the designs do not show, in the spec’s terms', () => {
    expect(warningText({ type: 'unranked-seat', gameId: 'Ark Nova', playerId: 'Dan W' })).toBe(
      'Dan W: unranked seat at Ark Nova',
    )
  })

  it('a Yes player with no seat, which only a plan edited by hand has', () => {
    expect(warningText({ type: 'yes-unseated', playerId: 'Dan W' })).toBe('Dan W: said Yes, not seated')
  })

  it('a Maybe with no seat, as the plan screens word it', () => {
    expect(warningText({ type: 'maybe-unseated', playerId: 'Fran O' })).toBe(
      'Fran O: Maybe, not seated. No running game they ranked has a free seat',
    )
  })
})
