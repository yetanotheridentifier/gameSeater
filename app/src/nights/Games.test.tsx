import type { NightDetail as Night, Suggestion } from '@gameseater/core'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import NightDetail from './NightDetail.tsx'
import type { NightsApi } from './Nights.tsx'
import { dateCalls, planCalls } from '../tables/fixtures.ts'

/** The games on a night (S6) and the Suggest and Edit game sheets (S8). */

const scrollIntoView = vi.fn()
beforeEach(() => {
  // jsdom lays nothing out, so it has no scrollIntoView.
  Element.prototype.scrollIntoView = scrollIntoView
})
afterEach(() => {
  cleanup()
  scrollIntoView.mockClear()
})

const me = {
  id: '00000000-0000-4000-8000-000000000001',
  secret: '5eed0000000000000000000000000001',
  displayName: 'Jim B',
  registered: true,
}
const credentials = { id: me.id, secret: me.secret }
const NIGHT = '00000000-0000-4000-8000-000000000201'

const brass: Suggestion = {
  id: '00000000-0000-4000-8000-000000000301',
  name: 'Brass: Birmingham',
  preferredPlayers: 4,
  minPlayers: 3,
  maxPlayers: 4,
  canEdit: false,
  rankedBy: 5,
  teachers: 2,
}
const cascadia: Suggestion = {
  id: '00000000-0000-4000-8000-000000000302',
  name: 'Cascadia',
  preferredPlayers: 3,
  minPlayers: null,
  maxPlayers: null,
  canEdit: true,
  rankedBy: 0,
  teachers: 0,
}
const night = (suggestions: Suggestion[], overrides: Partial<Night> = {}): Night => ({
  id: NIGHT,
  groupId: '00000000-0000-4000-8000-000000000101',
  groupName: 'Thursday Games',
  startsAt: '2099-01-08T19:00:00.000Z',
  location: 'The Dice Box',
  status: 'open',
  dateOptionCount: 0,
  myAttendance: null,
  attendees: [],
  declined: 0,
  suggestions,
  canRespond: true,
  canSuggest: true,
  dateOptions: [],
  canEdit: false,
  canDelete: false,
  canPlan: false,
  tablesPublished: false,
  yourTable: null,
  ...overrides,
})

function fakeApi(shown: Night) {
  return {
    getNight: vi.fn<NightsApi['getNight']>(async () => shown),
    editNight: vi.fn<NightsApi['editNight']>(async () => shown),
    cancelNight: vi.fn<NightsApi['cancelNight']>(async () => shown),
    deleteNight: vi.fn<NightsApi['deleteNight']>(async () => undefined),
    listLocations: vi.fn<NightsApi['listLocations']>(async () => []),
    listGameNames: vi.fn<NightsApi['listGameNames']>(async () => []),
    suggestGame: vi.fn<NightsApi['suggestGame']>(async () => shown),
    editGame: vi.fn<NightsApi['editGame']>(async () => shown),
    withdrawGame: vi.fn<NightsApi['withdrawGame']>(async () => shown),
    getMyResponse: vi.fn<NightsApi['getMyResponse']>(async () => ({ attendance: 'yes', ranking: [] })),
    saveMyResponse: vi.fn<NightsApi['saveMyResponse']>(async () => shown),
    ...planCalls(),
    ...dateCalls(),
  }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const nameField = () => screen.getByLabelText('Game') as HTMLInputElement
const typeName = (value: string) => fireEvent.change(nameField(), { target: { value } })
const press = (name: string, times = 1) => {
  for (let i = 0; i < times; i++) fireEvent.click(button(name))
}
/** What the three counts show, such as `3auto`, `4`, `5auto`. */
const counts = () => ['Min', 'Best', 'Max'].map(label => within(screen.getByRole('group', { name: label })).getByTestId('count').textContent)

async function open(shown: Night) {
  const api = fakeApi(shown)
  render(<NightDetail player={me} nightId={NIGHT} api={api} onBack={() => {}} />)
  await screen.findByRole('heading', { level: 1, name: 'Thursday Games' })
  return api
}
async function openSuggest(shown = night([brass, cascadia])) {
  const api = await open(shown)
  press('Suggest')
  screen.getByRole('dialog', { name: 'Suggest' })
  return api
}

describe('the games on a night (S6)', () => {
  it('lists them with how many ranked and can teach each, and lets the player open only their own', async () => {
    await open(night([brass, cascadia, { ...brass, id: NIGHT, name: 'Go', preferredPlayers: 2, minPlayers: 2, maxPlayers: 2 }]))
    expect(screen.getByText('Games · 3')).toBeTruthy()
    const rows = within(screen.getByRole('list', { name: 'Games' })).getAllByRole('listitem')
    expect(rows.map(row => row.textContent)).toEqual([
      'Brass: BirminghamRanked by 5 · 3–4 players2 can teach',
      'CascadiaRanked by 0 · 2–4 playersNo teacher',
      'GoRanked by 5 · 2 players2 can teach',
    ])
    expect(rows.map(row => within(row).queryAllByRole('button').length)).toEqual([0, 1, 0])
  })

  it('invites the first suggestion when there are none', async () => {
    await open(night([]))
    expect(screen.getByRole('heading', { name: 'No games yet' })).toBeTruthy()
    expect(screen.getByText('Suggest the first one.')).toBeTruthy()
    press('Suggest a game')
    expect(screen.getByRole('dialog', { name: 'Suggest' })).toBeTruthy()
  })

  it('offers nothing to suggest or edit once the night takes no more games', async () => {
    await open(night([brass, { ...cascadia, canEdit: false }], { status: 'locked', canSuggest: false, canRespond: false }))
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /Suggest|Cascadia/ })).toBeNull()
    cleanup()

    await open(night([], { canSuggest: false, canRespond: false }))
    expect(screen.getByText('No games were suggested.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Suggest/ })).toBeNull()
  })
})

describe('who may suggest', () => {
  it('tells a player who has not said Yes what to answer, and offers no way to suggest', async () => {
    await open(night([brass], { myAttendance: 'maybe', canSuggest: false }))
    expect(screen.getByText('Answer Yes to suggest a game.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Suggest/ })).toBeNull()
    cleanup()

    await open(night([], { canSuggest: false }))
    expect(screen.getByText('Answer Yes to suggest a game.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Suggest/ })).toBeNull()
    cleanup()

    await open(night([brass]))
    expect(screen.queryByText('Answer Yes to suggest a game.')).toBeNull()
  })

  it('says nothing of it once the night takes no more games', async () => {
    await open(night([brass], { status: 'locked', canSuggest: false, canRespond: false }))
    expect(screen.queryByText('Answer Yes to suggest a game.')).toBeNull()
  })
})

describe('Suggest (S8)', () => {
  it('adds a game with automatic min and max, and shows it in the list', async () => {
    const api = await openSuggest()
    const heat = { ...cascadia, id: NIGHT, name: 'Heat', preferredPlayers: 5 }
    api.suggestGame.mockResolvedValue(night([brass, cascadia, heat]))
    expect(button('Add').disabled).toBe(true)
    expect(counts()).toEqual(['3auto', '4', '5auto'])
    expect(screen.getByText('Min and max follow Best unless you change them.')).toBeTruthy()
    typeName('  Heat ')
    press('More best')
    expect(counts()).toEqual(['4auto', '5', '6auto'])
    fireEvent.click(button('Add'))
    expect(await screen.findByText('Games · 3')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.suggestGame).toHaveBeenCalledWith(credentials, NIGHT, {
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: 'Heat',
      preferredPlayers: 5,
      minPlayers: null,
      maxPlayers: null,
    })
  })

  it('keeps a min or max once it is changed, and moves it only when Best would pass it', async () => {
    const api = await openSuggest()
    press('More max', 3)
    press('More best')
    expect(counts()).toEqual(['4auto', '5', '8'])
    press('Fewer min', 2)
    press('Fewer best')
    expect(counts()).toEqual(['2', '4', '8'])
    press('More best', 5)
    expect(counts()).toEqual(['2', '9', '9'])
    typeName('Heat')
    fireEvent.click(button('Add'))
    await waitFor(() =>
      expect(api.suggestGame.mock.calls[0]?.[2]).toMatchObject({ preferredPlayers: 9, minPlayers: 2, maxPlayers: 9 }),
    )
  })

  it('stops at 2 and at 30, and never lets min or max cross Best', async () => {
    await openSuggest()
    press('Fewer best', 2)
    expect(counts()).toEqual(['2auto', '2', '3auto'])
    expect(button('Fewer best').disabled).toBe(true)
    expect(button('Fewer min').disabled).toBe(true)
    expect(button('More min').disabled).toBe(true)
    press('Fewer max')
    expect(counts()).toEqual(['2auto', '2', '2'])
    expect(button('Fewer max').disabled).toBe(true)
    press('More best', 28)
    expect(counts()).toEqual(['29auto', '30', '30'])
    expect(button('More best').disabled).toBe(true)
    expect(button('More max').disabled).toBe(true)
  })

  it('says when the game is already suggested, however it is typed, and leads to My response, ready to rank it', async () => {
    const api = await openSuggest()
    typeName('brass birmingham')
    expect(screen.getByRole('status').textContent).toBe('Brass: Birmingham is already suggested.Rank it instead')
    expect(button('Add').disabled).toBe(true)
    expect(screen.queryByRole('group', { name: 'Best' })).toBeNull()
    fireEvent.click(button('Rank it instead'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByRole('heading', { level: 1, name: 'My response' })).toBeTruthy()
    const rank = await screen.findByRole('button', { name: 'Rank Brass: Birmingham' })
    expect(document.activeElement).toBe(rank)
    expect(scrollIntoView.mock.contexts).toEqual([rank])
    expect(api.suggestGame).not.toHaveBeenCalled()
  })

  it('shows the same prompt when someone else has just suggested the game', async () => {
    const api = await openSuggest(night([cascadia]))
    api.suggestGame.mockRejectedValue(new ApiError(409, 'duplicate'))
    api.getNight.mockResolvedValue(night([cascadia, brass]))
    typeName('Brass Birmingham')
    fireEvent.click(button('Add'))
    expect(await screen.findByText(/is already suggested\./)).toBeTruthy()
    expect(nameField().value).toBe('Brass Birmingham')
    expect(screen.queryByText(/Couldn't save/)).toBeNull()
  })

  it.each([
    [new TypeError('offline'), "Couldn't save. Your changes are still here."],
    [new ApiError(409, 'cap-reached'), 'This night already has 30 games.'],
    [new ApiError(409, 'night-closed'), 'This night no longer takes games.'],
  ])('keeps the form and says why when saving fails: %s', async (error, message) => {
    const api = await openSuggest()
    api.suggestGame.mockRejectedValueOnce(error)
    typeName('Heat')
    fireEvent.click(button('Add'))
    expect((await screen.findByRole('status')).textContent).toBe(message)
    expect(nameField().value).toBe('Heat')
    fireEvent.click(button('Add'))
    await waitFor(() => expect(api.suggestGame).toHaveBeenCalledTimes(2))
    const [first, second] = api.suggestGame.mock.calls
    expect(second?.[2].id).toBe(first?.[2].id)
  })

  it('says which characters a name can have', async () => {
    await openSuggest()
    typeName('Heat 🎲')
    expect(screen.getByRole('status').textContent).toBe('Use letters, numbers and punctuation.')
    expect(button('Add').disabled).toBe(true)
  })

  it('closes the keyboard on Enter in the name, rather than adding the game before the counts are seen', async () => {
    const api = await openSuggest()
    typeName('Heat')
    nameField().focus()
    expect(fireEvent.keyDown(nameField(), { key: 'Enter' })).toBe(false)
    expect(document.activeElement).not.toBe(nameField())
    expect(api.suggestGame).not.toHaveBeenCalled()
  })
})

describe('names suggested before (S8)', () => {
  const offers = () => screen.queryByRole('list', { name: 'Previous games' })

  it('offers them as the name is typed, and a pick fills the name but not the counts', async () => {
    const api = await openSuggest()
    api.listGameNames.mockResolvedValue(['Café', 'Café International'])
    expect(offers()).toBeNull()
    press('More best')
    typeName(' cafe')
    const list = await screen.findByRole('list', { name: 'Previous games' })
    expect(api.listGameNames).toHaveBeenLastCalledWith(credentials, night([]).groupId, 'cafe')
    fireEvent.click(within(list).getByRole('button', { name: 'Café' }))
    expect(nameField().value).toBe('Café')
    expect(offers()).toBeNull()
    expect(counts()).toEqual(['4auto', '5', '6auto'])
    // What was picked is not looked up again.
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(api.listGameNames).toHaveBeenCalledOnce()
    fireEvent.click(button('Add'))
    await waitFor(() => expect(api.suggestGame.mock.calls[0]?.[2]).toMatchObject({ name: 'Café', preferredPlayers: 5 }))
  })

  it('leads from a name already on the night to its prompt, with nothing else offered', async () => {
    const api = await openSuggest()
    api.listGameNames.mockResolvedValue(['Brass: Birmingham', 'Brass: Lancashire'])
    typeName('bras')
    fireEvent.click(await screen.findByRole('button', { name: 'Brass: Birmingham' }))
    expect(screen.getByText(/is already suggested\./)).toBeTruthy()

    typeName('brass')
    await screen.findByRole('list', { name: 'Previous games' })
    typeName('brass birmingham')
    expect(screen.getByText(/is already suggested\./)).toBeTruthy()
    expect(offers()).toBeNull()
  })

  it('puts the names away with the keyboard, to show the player counts', async () => {
    const api = await openSuggest()
    api.listGameNames.mockResolvedValue(['Heat: Pedal to the Metal'])
    typeName('Heat')
    await screen.findByRole('list', { name: 'Previous games' })
    fireEvent.keyDown(nameField(), { key: 'Enter' })
    expect(offers()).toBeNull()
    expect(nameField().value).toBe('Heat')
  })

  it('takes any name when they cannot be had', async () => {
    const api = await openSuggest()
    api.listGameNames.mockRejectedValue(new TypeError('offline'))
    typeName('Heat')
    await waitFor(() => expect(api.listGameNames).toHaveBeenCalled())
    expect(offers()).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    expect(button('Add').disabled).toBe(false)
  })
})

describe('a group admin and other players’ games', () => {
  const admin = { canDelete: true }

  it('can withdraw one after being asked, with nothing to edit', async () => {
    const api = await open(night([brass, cascadia], admin))
    api.withdrawGame.mockResolvedValue(night([cascadia], admin))
    const rows = screen.getAllByRole('listitem')
    expect(rows.map(row => within(row).getAllByRole('button').map(({ ariaLabel }) => ariaLabel))).toEqual([
      ['Withdraw Brass: Birmingham'],
      ['Edit Cascadia, ranked by 0, 2–4 players, no teacher'],
    ])
    press('Withdraw Brass: Birmingham')
    let confirm = screen.getByRole('dialog', { name: 'Withdraw Brass: Birmingham?' })
    expect(within(confirm).getByText('Rankings for it are removed.')).toBeTruthy()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.withdrawGame).not.toHaveBeenCalled()

    press('Withdraw Brass: Birmingham')
    confirm = screen.getByRole('dialog', { name: 'Withdraw Brass: Birmingham?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Withdraw' }))
    expect(await screen.findByText('Games · 1')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.withdrawGame).toHaveBeenCalledWith(credentials, brass.id)
  })

  it('is offered nothing once the night takes no more games', async () => {
    await open(night([brass], { ...admin, status: 'locked', canSuggest: false, canRespond: false }))
    expect(within(screen.getByRole('listitem')).queryByRole('button')).toBeNull()
  })

  it('is not offered to a night’s organiser who is no admin', async () => {
    await open(night([brass], { canEdit: true }))
    expect(within(screen.getByRole('listitem')).queryByRole('button')).toBeNull()
  })
})

describe('Edit game (S8)', () => {
  async function openEdit(shown = night([brass, cascadia])) {
    const api = await open(shown)
    press('Edit Cascadia, ranked by 0, 2–4 players, no teacher')
    screen.getByRole('dialog', { name: 'Edit game' })
    return api
  }

  it('opens on what was saved, and saves the change', async () => {
    const api = await openEdit()
    api.editGame.mockResolvedValue(night([brass, { ...cascadia, name: 'Cascadia Junior', maxPlayers: 5 }]))
    expect(nameField().value).toBe('Cascadia')
    expect(counts()).toEqual(['2auto', '3', '4auto'])
    expect(button('Save').disabled).toBe(true)
    typeName('CASCADIA')
    expect(button('Save').disabled).toBe(false)
    typeName('Cascadia Junior')
    press('More max')
    fireEvent.click(button('Save'))
    expect(await screen.findByText('Ranked by 0 · 2–5 players')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.editGame).toHaveBeenCalledWith(credentials, cascadia.id, {
      name: 'Cascadia Junior',
      preferredPlayers: 3,
      minPlayers: null,
      maxPlayers: 5,
    })
  })

  it('blocks the name of another game on the night', async () => {
    await openEdit()
    typeName('BRASS BIRMINGHAM')
    expect(screen.getByText(/is already suggested\./)).toBeTruthy()
    expect(button('Save').disabled).toBe(true)
  })

  it('withdraws only after asking, and takes the game off the list', async () => {
    const api = await openEdit()
    api.withdrawGame.mockResolvedValue(night([brass]))
    press('Withdraw suggestion')
    let confirm = screen.getByRole('dialog', { name: 'Withdraw Cascadia?' })
    expect(within(confirm).getByText('Rankings for it are removed.')).toBeTruthy()
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    expect(api.withdrawGame).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Edit game' })).toBeTruthy()

    press('Withdraw suggestion')
    confirm = screen.getByRole('dialog', { name: 'Withdraw Cascadia?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Withdraw' }))
    expect(await screen.findByText('Games · 1')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('Cascadia')).toBeNull()
    expect(api.withdrawGame).toHaveBeenCalledWith(credentials, cascadia.id)
  })

  it('says so and stays when withdrawing fails', async () => {
    const api = await openEdit()
    api.withdrawGame.mockRejectedValue(new TypeError('offline'))
    press('Withdraw suggestion')
    const confirm = screen.getByRole('dialog', { name: 'Withdraw Cascadia?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Withdraw' }))
    expect(await within(confirm).findByText("Couldn't save. Try again.")).toBeTruthy()
  })
})
