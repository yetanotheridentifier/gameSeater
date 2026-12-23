import type { MyResponse, NightDetail as Night, Reply, Suggestion } from '@gameseater/core'
import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import NightDetail from './NightDetail.tsx'
import type { NightsApi } from './Nights.tsx'
import { dateCalls, planCalls } from '../tables/fixtures.ts'

/** My response (S9), and the parts of a night (S6) it feeds: the quick reply and who's coming. */

beforeEach(() => {
  // jsdom lays nothing out, so it has neither of these.
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
})
afterEach(cleanup)

const me = {
  id: '00000000-0000-4000-8000-000000000001',
  secret: '5eed0000000000000000000000000001',
  displayName: 'Jim B',
  registered: true,
}
const credentials = { id: me.id, secret: me.secret }
const NIGHT = '00000000-0000-4000-8000-000000000201'
const GAMES = ['Brass', 'Cascadia', 'Ark Nova', 'Heat'] as const
type Name = (typeof GAMES)[number]
const idOf = (name: Name) => `00000000-0000-4000-8000-00000000030${GAMES.indexOf(name) + 1}`

const game = (name: Name): Suggestion => ({
  id: idOf(name),
  name,
  preferredPlayers: 3,
  minPlayers: null,
  maxPlayers: null,
  canEdit: false,
  rankedBy: 0,
  teachers: 0,
})
const night = (overrides: Partial<Night> = {}): Night => ({
  id: NIGHT,
  groupId: '00000000-0000-4000-8000-000000000101',
  groupName: 'Thursday Games',
  startsAt: new Date(2099, 0, 8, 19).toISOString(),
  location: 'The Dice Box',
  status: 'open',
  dateOptionCount: 0,
  myAttendance: null,
  attendees: [],
  declined: 0,
  suggestions: GAMES.map(game),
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
/** A response ranking the games in order; one ending `*` can be taught. */
const response = (attendance: Reply | null, ...names: (Name | `${Name}*`)[]): MyResponse => ({
  attendance,
  ranking: names.map((name, i) => ({
    gameId: idOf(name.replace(/\*$/, '') as Name),
    rank: i + 1,
    canTeach: name.endsWith('*'),
  })),
})

function fakeApi(shown: Night, mine: MyResponse) {
  const unused = async () => shown
  return {
    getNight: vi.fn<NightsApi['getNight']>(async () => shown),
    editNight: vi.fn<NightsApi['editNight']>(unused),
    cancelNight: vi.fn<NightsApi['cancelNight']>(unused),
    deleteNight: vi.fn<NightsApi['deleteNight']>(async () => undefined),
    listLocations: vi.fn<NightsApi['listLocations']>(async () => []),
    listGameNames: vi.fn<NightsApi['listGameNames']>(async () => []),
    suggestGame: vi.fn<NightsApi['suggestGame']>(unused),
    editGame: vi.fn<NightsApi['editGame']>(unused),
    withdrawGame: vi.fn<NightsApi['withdrawGame']>(unused),
    getMyResponse: vi.fn<NightsApi['getMyResponse']>(async () => mine),
    saveMyResponse: vi.fn<NightsApi['saveMyResponse']>(unused),
    ...planCalls(),
    ...dateCalls(),
  }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const press = (name: string | RegExp) => fireEvent.click(button(name))
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
const pressed = () =>
  ['Yes', 'Maybe', 'No'].filter(reply => button(reply).getAttribute('aria-pressed') === 'true')

async function openNight(shown = night(), mine = response(null)) {
  const api = fakeApi(shown, mine)
  render(<NightDetail player={me} nightId={NIGHT} api={api} onBack={() => {}} />)
  await heading('Thursday Games')
  return api
}
async function open(mine = response(null), shown = night({ myAttendance: mine.attendance })) {
  const api = await openNight(shown, mine)
  press('My response')
  await screen.findByText('Thursday Games · Thu 8 Jan')
  return api
}
/** The ranked games in order, as each row's button names them. */
const ranked = () =>
  within(screen.getByRole('list', { name: 'Your ranking' }))
    .queryAllByRole('button')
    .map(({ ariaLabel }) => ariaLabel)
const unranked = () => screen.queryAllByRole('button', { name: /^Rank / }).map(({ ariaLabel }) => ariaLabel)
/** Opens a ranked game's sheet and picks an action. */
function act(name: string, action: string) {
  press(new RegExp(`^${name}, ranked`))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: action }))
}
const teach = (name: string) => screen.getByRole('checkbox', { name: `Can teach ${name}` }) as HTMLInputElement

describe('My response (S9)', () => {
  it('starts empty, and saves the reply, the order and Can teach in one go, then returns to the night', async () => {
    const api = await open()
    expect(pressed()).toEqual([])
    // Only a Yes or Maybe ranks (FR-RP-2): until one is chosen there is nothing to rank.
    expect(screen.getByText('Choose Yes or Maybe to rank games.')).toBeTruthy()
    expect(unranked()).toEqual([])
    expect(button('Save').disabled).toBe(true)
    expect(screen.getByText('Choose Yes, Maybe or No to save.')).toBeTruthy()

    press('Yes')
    expect(screen.queryByText('Choose Yes or Maybe to rank games.')).toBeNull()
    expect(screen.getByText('Tap + on a game to rank it. Your first pick is 1.')).toBeTruthy()
    expect(unranked()).toEqual(['Rank Brass', 'Rank Cascadia', 'Rank Ark Nova', 'Rank Heat'])
    press('Rank Heat')
    press('Rank Brass')
    fireEvent.click(teach('Brass'))
    expect(screen.queryByText('Choose Yes, Maybe or No to save.')).toBeNull()
    expect(ranked()).toEqual(['Heat, ranked 1, 2–4 players', 'Brass, ranked 2, 2–4 players'])
    expect(api.saveMyResponse).not.toHaveBeenCalled()

    api.saveMyResponse.mockResolvedValue(night({ myAttendance: 'yes', attendees: [{ displayName: 'Jim B', attendance: 'yes' }] }))
    press('Save')
    await heading('Thursday Games')
    expect(api.saveMyResponse.mock.calls).toEqual([[credentials, NIGHT, response('yes', 'Heat', 'Brass*')]])
    expect(pressed()).toEqual(['Yes'])
    expect(button('1 coming')).toBeTruthy()
  })

  it('opens on what was saved, with a hint for Can teach', async () => {
    await open(response('maybe', 'Cascadia', 'Brass*'))
    expect(pressed()).toEqual(['Maybe'])
    expect(ranked()).toEqual(['Cascadia, ranked 1, 2–4 players', 'Brass, ranked 2, 2–4 players'])
    expect([teach('Cascadia').checked, teach('Brass').checked]).toEqual([false, true])
    expect(screen.getByText('Teach: tick if you know the rules well enough to explain them.')).toBeTruthy()
    expect(screen.getByText("As a Maybe, you're seated after everyone who said Yes.")).toBeTruthy()
    press('Yes')
    expect(screen.queryByText(/As a Maybe/)).toBeNull()
  })

  it('hides the ranking behind a No, and keeps it for a change of mind', async () => {
    const api = await open(response('yes', 'Brass*'))
    press('No')
    expect(screen.getByText("You're not coming. You can change this until responses are locked.")).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
    press('Save')
    await heading('Thursday Games')
    expect(api.saveMyResponse.mock.calls[0]?.[2]).toEqual(response('no', 'Brass*'))
  })

  it('says when it could not be loaded', async () => {
    const api = await openNight()
    api.getMyResponse.mockRejectedValue(new TypeError('offline'))
    press('My response')
    expect((await screen.findByRole('status')).textContent).toBe("Couldn't load your response. Check your connection.")
    press('Back')
    await heading('Thursday Games')
  })
})

describe('ranking without dragging (NFR-9)', () => {
  it('moves a game up and down and removes it from its sheet, saying where it went and keeping the focus', async () => {
    await open(response('yes', 'Brass*', 'Cascadia', 'Ark Nova'))
    const said = () => screen.getByTestId('announcement').textContent
    press('Cascadia, ranked 2, 2–4 players')
    expect(screen.getByRole('dialog', { name: 'Cascadia · ranked 2' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(document.activeElement).toBe(button(/^Cascadia/))

    act('Cascadia', 'Move up')
    expect(ranked().map(label => label?.split(',')[0])).toEqual(['Cascadia', 'Brass', 'Ark Nova'])
    expect(said()).toBe('Cascadia is now 1 of 3.')
    expect(document.activeElement).toBe(button('Cascadia, ranked 1, 2–4 players'))
    // Can teach stays with its game.
    expect([teach('Cascadia').checked, teach('Brass').checked]).toEqual([false, true])

    act('Brass', 'Move down')
    expect(ranked().map(label => label?.split(',')[0])).toEqual(['Cascadia', 'Ark Nova', 'Brass'])
    act('Ark Nova', 'Remove from ranking')
    expect(ranked()).toEqual(['Cascadia, ranked 1, 2–4 players', 'Brass, ranked 2, 2–4 players'])
    expect(said()).toBe('Ark Nova is no longer ranked.')
    expect(document.activeElement).toBe(button('Rank Ark Nova'))
  })

  it('offers no move past either end', async () => {
    await open(response('yes', 'Brass', 'Cascadia'))
    press(/^Brass, ranked/)
    expect([button('Move up').disabled, button('Move down').disabled]).toEqual([true, false])
    press('Cancel')
    press(/^Cascadia, ranked/)
    expect([button('Move up').disabled, button('Move down').disabled]).toEqual([false, true])
  })

  it('moves on to the next game left to rank, then to the one just ranked', async () => {
    await open(response('yes', 'Brass', 'Cascadia'))
    press('Rank Ark Nova')
    expect(document.activeElement).toBe(button('Rank Heat'))
    press('Rank Heat')
    expect(unranked()).toEqual([])
    expect(screen.queryByText('Not ranked')).toBeNull()
    expect(document.activeElement).toBe(button('Heat, ranked 4, 2–4 players'))
  })
})

describe('dragging', () => {
  const ROW = 60
  /** jsdom has no PointerEvent, so the position is put on a plain event. */
  function point(type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel', handle: Element, clientY: number) {
    const event = createEvent[type](handle, { button: 0 })
    Object.defineProperty(event, 'clientY', { value: clientY })
    fireEvent(handle, event)
  }
  const names = () => ranked().map(label => label?.split(',')[0])
  const handle = (name: string) => screen.getByTestId(`drag ${name}`)

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(ROW)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('puts a game where it is let go, showing its new rank on the way', async () => {
    await open(response('yes', 'Brass', 'Cascadia', 'Ark Nova'))
    point('pointerDown', handle('Brass'), 100)
    point('pointerMove', handle('Brass'), 100 + ROW * 1.6)
    expect(screen.getAllByTestId('rank').map(({ textContent }) => textContent)).toEqual(['3', '1', '2'])
    point('pointerUp', handle('Brass'), 100 + ROW * 1.6)
    expect(names()).toEqual(['Cascadia', 'Ark Nova', 'Brass'])
    expect(screen.getByTestId('announcement').textContent).toBe('Brass is now 3 of 3.')
  })

  it('stops at the ends, and changes nothing if let go in place or interrupted', async () => {
    await open(response('yes', 'Brass', 'Cascadia', 'Ark Nova'))
    point('pointerDown', handle('Ark Nova'), 500)
    point('pointerMove', handle('Ark Nova'), -900)
    point('pointerUp', handle('Ark Nova'), -900)
    expect(names()).toEqual(['Ark Nova', 'Brass', 'Cascadia'])

    point('pointerDown', handle('Brass'), 100)
    point('pointerMove', handle('Brass'), 100 + ROW * 0.4)
    point('pointerUp', handle('Brass'), 100 + ROW * 0.4)
    expect(names()).toEqual(['Ark Nova', 'Brass', 'Cascadia'])

    point('pointerDown', handle('Brass'), 100)
    point('pointerMove', handle('Brass'), 100 + ROW)
    point('pointerCancel', handle('Brass'), 100 + ROW)
    expect(names()).toEqual(['Ark Nova', 'Brass', 'Cascadia'])
  })
})

describe('leaving My response', () => {
  const sheet = () => screen.getByRole('dialog', { name: 'Save your changes?' })

  it('goes straight back when nothing changed, even if something was changed and changed back', async () => {
    const api = await open(response('yes', 'Brass', 'Cascadia'))
    act('Brass', 'Move down')
    act('Brass', 'Move up')
    press('Back')
    await heading('Thursday Games')
    expect(api.saveMyResponse).not.toHaveBeenCalled()
  })

  it('asks before losing changes: stay, discard them, or save them (agreed in #15)', async () => {
    const api = await open(response('yes', 'Brass'))
    press('Rank Heat')
    press('Back')
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Cancel' }))
    expect(ranked()).toHaveLength(2)
    press('Back')
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Discard' }))
    await heading('Thursday Games')
    expect(api.saveMyResponse).not.toHaveBeenCalled()

    press('My response')
    await screen.findByRole('list', { name: 'Your ranking' })
    expect(ranked()).toHaveLength(1)
    fireEvent.click(teach('Brass'))
    press('Back')
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Save' }))
    await heading('Thursday Games')
    expect(api.saveMyResponse.mock.calls).toEqual([[credentials, NIGHT, response('yes', 'Brass*')]])
  })

  it('has the browser ask before closing the page with unsaved changes', async () => {
    await open(response('yes', 'Brass'))
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(leave()).toBe(false)
    press('Maybe')
    expect(leave()).toBe(true)
    press('Yes')
    expect(leave()).toBe(false)
  })
})

describe('when saving My response fails', () => {
  it('keeps the changes, and tries again', async () => {
    const api = await open(response('yes', 'Brass'))
    api.saveMyResponse.mockRejectedValueOnce(new TypeError('offline'))
    press('Rank Heat')
    press('Save')
    expect(await screen.findByText("Couldn't save. Your changes are still here.")).toBeTruthy()
    expect(ranked()).toHaveLength(2)
    press('Try again')
    await heading('Thursday Games')
    expect(api.saveMyResponse.mock.calls[1]).toEqual([credentials, NIGHT, response('yes', 'Brass', 'Heat')])
  })

  it('drops a game withdrawn meanwhile, says so, and lets the player check before saving again', async () => {
    const api = await open(response('yes', 'Brass', 'Cascadia'))
    const left = night({ myAttendance: 'yes', suggestions: [game('Brass'), game('Heat')] })
    api.saveMyResponse.mockRejectedValueOnce(new ApiError(409, 'game-gone'))
    api.getNight.mockResolvedValue(left)
    press('Rank Heat')
    press('Save')
    expect(
      await screen.findByText("Cascadia was withdrawn, so it's no longer in your ranking. Check it and save again."),
    ).toBeTruthy()
    expect(ranked()).toEqual(['Brass, ranked 1, 2–4 players', 'Heat, ranked 2, 2–4 players'])
    expect(unranked()).toEqual([])
    press('Save')
    await heading('Thursday Games')
    expect(api.saveMyResponse.mock.calls[1]?.[2]).toEqual(response('yes', 'Brass', 'Heat'))
  })

  it.each([
    ['locked', { status: 'locked' }, 'Responses are locked. Ask the organiser to unlock.'],
    ['over', {}, 'This night is over. Responses are closed.'],
  ] as const)('shows what was last saved once the night is %s', async (_label, change, text) => {
    const api = await open(response('yes', 'Brass*'))
    api.saveMyResponse.mockRejectedValue(new ApiError(409, 'night-closed'))
    api.getNight.mockResolvedValue(night({ ...change, myAttendance: 'yes', canSuggest: false, canRespond: false }))
    press('Rank Heat')
    press('Save')
    expect(await screen.findByText(text)).toBeTruthy()
    expect(screen.getByText("Your changes weren't saved.")).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Your ranking' }).textContent).toBe('1BrassTeaching')
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    press('Back')
    await heading('Thursday Games')
  })

  it('returns to the night, now cancelled, if it was cancelled meanwhile', async () => {
    const api = await open(response('yes', 'Brass'))
    api.saveMyResponse.mockRejectedValue(new ApiError(409, 'night-closed'))
    api.getNight.mockResolvedValue(night({ status: 'cancelled', canSuggest: false, canRespond: false }))
    press('Maybe')
    press('Save')
    expect(await screen.findByRole('heading', { name: 'This night is cancelled' })).toBeTruthy()
  })
})

describe('a locked night', () => {
  it.each([
    ['yes', "You're coming"],
    ['maybe', 'You might be coming'],
    ['no', "You're not coming"],
    [null, "You didn't reply"],
  ] as const)('shows My response read only: %s', async (attendance, text) => {
    const ranking = attendance === 'no' || attendance === null ? [] : (['Brass*', 'Heat'] as const)
    await open(response(attendance, ...ranking), night({ myAttendance: attendance, status: 'locked', canSuggest: false, canRespond: false }))
    expect(screen.getByText(text)).toBeTruthy()
    expect(screen.getByText('Responses are locked. Ask the organiser to unlock.')).toBeTruthy()
    expect(screen.queryByRole('list')?.textContent ?? null).toBe(ranking.length ? '1BrassTeaching2Heat' : null)
    expect(screen.getAllByRole('button').map(({ ariaLabel }) => ariaLabel)).toEqual(['Back'])
  })
})

describe('the parts of the night My response feeds (S6)', () => {
  it('replies at one tap, keeping the ranking already there', async () => {
    const api = await openNight(night(), response(null, 'Brass*', 'Heat'))
    expect(pressed()).toEqual([])
    api.saveMyResponse.mockResolvedValue(night({ myAttendance: 'maybe', attendees: [{ displayName: 'Jim B', attendance: 'maybe' }] }))
    press('Maybe')
    expect(pressed()).toEqual(['Maybe'])
    expect(await screen.findByRole('button', { name: '0 coming · 1 maybe' })).toBeTruthy()
    expect(api.saveMyResponse.mock.calls).toEqual([[credentials, NIGHT, response('maybe', 'Brass*', 'Heat')]])
    press('Maybe')
    expect(api.saveMyResponse).toHaveBeenCalledOnce()
  })

  it('shows the reply as it was when it could not be saved, and why', async () => {
    const api = await openNight(night({ myAttendance: 'yes' }), response('yes'))
    api.saveMyResponse.mockRejectedValueOnce(new TypeError('offline'))
    press('No')
    expect(await screen.findByText("Couldn't save. Try again.")).toBeTruthy()
    expect(pressed()).toEqual(['Yes'])

    api.saveMyResponse.mockRejectedValueOnce(new ApiError(409, 'night-closed'))
    api.getNight.mockResolvedValue(night({ myAttendance: 'yes', status: 'locked', canSuggest: false, canRespond: false }))
    press('No')
    expect(await screen.findByText('Responses are locked.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Your attendance' })).toBeNull()
    expect(button('My response')).toBeTruthy()
  })

  it('lists who is coming, and counts who cannot', async () => {
    await openNight(
      night({
        attendees: [
          { displayName: 'Jim B', attendance: 'yes' },
          { displayName: 'Sam K', attendance: 'yes' },
          { displayName: 'Ellie M', attendance: 'maybe' },
        ],
        declined: 1,
      }),
    )
    press('2 coming · 1 maybe')
    await heading("Who's coming")
    expect(screen.getByText("2 coming · 1 maybe · 1 can't make it")).toBeTruthy()
    expect(screen.getAllByRole('listitem').map(row => row.textContent)).toEqual(['JBJim BYes', 'SKSam KYes', 'EMEllie MMaybe'])
    press('Back')
    await heading('Thursday Games')
  })

  it('says when nobody is coming yet', async () => {
    await openNight()
    press('0 coming')
    expect(await screen.findByText('Nobody has said they are coming yet.')).toBeTruthy()
  })

  it('has nothing to reply to once the night is over', async () => {
    await openNight(night({ canSuggest: false, canRespond: false }))
    expect(screen.queryByRole('group', { name: 'Your attendance' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'My response' })).toBeNull()
    expect(screen.queryByText('Responses are locked.')).toBeNull()
  })

  it('offers a game ready to rank from the duplicate prompt, or its row when it is ranked already', async () => {
    await openNight(night({ myAttendance: 'yes' }), response('yes', 'Heat'))
    press('Suggest')
    fireEvent.change(screen.getByLabelText('Game'), { target: { value: 'heat' } })
    press('Rank it instead')
    await waitFor(() => expect(document.activeElement).toBe(button('Heat, ranked 1, 2–4 players')))
  })
})
