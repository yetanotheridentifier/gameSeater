import type { DateOptionView, MyResponse, NightDetail, NightSummary, Suggestion } from '@gameseater/core'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { dateCalls, planCalls } from '../tables/fixtures.ts'
import Nights, { type NightsApi } from './Nights.tsx'

/** Finding a date (S5, S6, S7, S9, S18, S19): FR-DP-1 to 9. */

beforeEach(() => {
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
const THURSDAY = '00000000-0000-4000-8000-000000000101'
const NIGHT = '00000000-0000-4000-8000-000000000201'
const [OPT1, OPT2, OPT3] = [1, 2, 3].map(n => `00000000-0000-4000-8000-00000000040${n}`) as [string, string, string]
const BRASS = '00000000-0000-4000-8000-000000000301'

const at = (year: number, month: number, day: number, hour: number, minute = 0) =>
  new Date(year, month - 1, day, hour, minute).toISOString()

const option = (id: string, startsAt: string, overrides: Partial<DateOptionView> = {}): DateOptionView => ({
  id,
  startsAt,
  yes: 0,
  maybe: 0,
  best: 0,
  enough: false,
  myAnswer: null,
  myBest: false,
  ...overrides,
})
const options = (): DateOptionView[] => [
  option(OPT1, at(2099, 1, 8, 19), { yes: 5, maybe: 2, best: 3, enough: true, myAnswer: 'yes', myBest: true }),
  option(OPT2, at(2099, 1, 9, 19, 30), { yes: 2, maybe: 3, best: 1, myAnswer: 'maybe' }),
  option(OPT3, at(2099, 1, 11, 14), { yes: 3, maybe: 1, best: 2, enough: true, myAnswer: 'no' }),
]
const game: Suggestion = {
  id: BRASS,
  name: 'Brass',
  preferredPlayers: 3,
  minPlayers: null,
  maxPlayers: null,
  canEdit: false,
  rankedBy: 0,
  teachers: 0,
}
const poll = (overrides: Partial<NightDetail> = {}): NightDetail => ({
  id: NIGHT,
  groupId: THURSDAY,
  groupName: 'Thursday Games',
  startsAt: null,
  location: 'The Dice Box',
  status: 'finding_date',
  dateOptionCount: 3,
  myAttendance: null,
  attendees: [],
  declined: 0,
  suggestions: [game],
  canRespond: true,
  canSuggest: true,
  dateOptions: options(),
  canEdit: false,
  canDelete: false,
  canPlan: false,
  tablesPublished: false,
  yourTable: null,
  ...overrides,
})
const summary = (overrides: Partial<NightSummary> = {}): NightSummary => ({
  id: NIGHT,
  groupId: THURSDAY,
  groupName: 'Thursday Games',
  startsAt: null,
  location: null,
  status: 'finding_date',
  dateOptionCount: 3,
  myAttendance: null,
  ...overrides,
})

function fakeApi(shown: NightDetail = poll(), mine: MyResponse = { attendance: null, ranking: [] }) {
  const unused = async () => shown
  return {
    listGroups: vi.fn<NightsApi['listGroups']>(async () => [
      { id: THURSDAY, name: 'Thursday Games', memberCount: 9, role: 'admin' },
    ]),
    listNights: vi.fn<NightsApi['listNights']>(async () => [summary()]),
    getNight: vi.fn<NightsApi['getNight']>(async () => shown),
    createNight: vi.fn<NightsApi['createNight']>(unused),
    editNight: vi.fn<NightsApi['editNight']>(unused),
    cancelNight: vi.fn<NightsApi['cancelNight']>(async () => poll({ status: 'cancelled' })),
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
    replaceDateOptions: vi.fn<NightsApi['replaceDateOptions']>(unused),
    saveDateAnswers: vi.fn<NightsApi['saveDateAnswers']>(unused),
    pickDate: vi.fn<NightsApi['pickDate']>(async () => poll({ status: 'open', startsAt: at(2099, 1, 8, 19), dateOptions: [] })),
  }
}
type FakeApi = ReturnType<typeof fakeApi>

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const press = (name: string | RegExp) => fireEvent.click(button(name))
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
/** Sets the Start picker, which is an hour and a minute. */
const typeStart = (time: string) => {
  const [hour = '', minute = ''] = time.split(':')
  type('Start hour', hour)
  type('Start minute', minute)
}

async function openNight(api: FakeApi, dates = 3) {
  render(<Nights player={me} api={api} openNightId={NIGHT} />)
  await screen.findByText(`Dates · ${dates}`)
}

describe('The night list (S5, FR-DP-8)', () => {
  it('shows a night finding a date by its number of dates, with no reply chip, and one that passed as No date picked', async () => {
    const api = fakeApi()
    api.listNights.mockImplementation(async (_credentials, which) =>
      which === 'past' ? [summary({ dateOptionCount: 2 })] : [summary()],
    )
    render(<Nights player={me} api={api} />)
    const row = (await screen.findAllByRole('button', { name: /Thursday Games/ }))[0]!
    expect(row.textContent).toBe('3 datesThursday GamesFind a date')
    fireEvent.click(button('Past'))
    await waitFor(() => expect(screen.getByRole('button', { name: /Thursday Games/ }).textContent).toContain('No date picked'))
  })

  it('shows the earliest date still to come, and Reply until the member has answered a date', async () => {
    const api = fakeApi()
    api.listNights.mockImplementation(async () => [
      summary({ earliestOptionAt: at(2099, 1, 11, 14), answeredAnyDate: false }),
    ])
    const { unmount } = render(<Nights player={me} api={api} />)
    const row = (await screen.findAllByRole('button', { name: /Thursday Games/ }))[0]!
    expect(row.textContent).toBe('3 datesThursday GamesFind a date · from Sun 11 JanReply')
    unmount()

    api.listNights.mockImplementation(async () => [
      summary({ earliestOptionAt: at(2099, 1, 11, 14), answeredAnyDate: true }),
    ])
    render(<Nights player={me} api={api} />)
    const answered = (await screen.findAllByRole('button', { name: /Thursday Games/ }))[0]!
    expect(answered.textContent).toBe('3 datesThursday GamesFind a date · from Sun 11 Jan')
  })

  it('shows no Reply on a cancelled night finding a date, and none under Past', async () => {
    const api = fakeApi()
    api.listNights.mockImplementation(async (_credentials, which) => [
      which === 'past'
        ? summary({ earliestOptionAt: null, answeredAnyDate: false })
        : summary({ status: 'cancelled', earliestOptionAt: at(2099, 1, 11, 14), answeredAnyDate: false }),
    ])
    render(<Nights player={me} api={api} />)
    const row = (await screen.findAllByRole('button', { name: /Thursday Games/ }))[0]!
    expect(row.textContent).not.toContain('Reply')
    fireEvent.click(button('Past'))
    await waitFor(() => expect(screen.getByRole('button', { name: /Thursday Games/ }).textContent).toBe('3 datesThursday GamesNo date picked'))
  })
})

describe('A night finding a date (S6)', () => {
  it('shows the dates with counts, Enough and my own answer in place of the date and attendance', async () => {
    await openNight(fakeApi())
    expect(screen.getByText('Find a date')).toBeTruthy()
    expect(screen.getByText('The Dice Box')).toBeTruthy()
    const dates = within(screen.getByRole('list', { name: 'Dates' })).getAllByRole('listitem')
    expect(dates.map(item => item.textContent)).toEqual([
      'Thu 8 Jan · 19:005 yes · 2 maybe · 3 bestEnough',
      'Fri 9 Jan · 19:302 yes · 3 maybe · 1 best',
      'Sun 11 Jan · 14:003 yes · 1 maybe · 2 bestEnough',
    ])
    expect(within(dates[0]!).getByRole('img', { name: 'You: Yes' })).toBeTruthy()
    expect(within(dates[0]!).getByRole('img', { name: 'Best for me' })).toBeTruthy()
    expect(within(dates[1]!).getByRole('img', { name: 'You: Maybe' })).toBeTruthy()
    expect(within(dates[2]!).getByRole('img', { name: 'You: No' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Your attendance' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Plan tables' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Pick' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^My response/ })).toBeNull()
  })

  it('opens Your dates from the action bar, and Rank games only once there is a Yes or Maybe', async () => {
    await openNight(fakeApi())
    expect(button('Your dates')).toBeTruthy()
    expect(button(/^Rank games/)).toBeTruthy()
    cleanup()
    const noneYet = poll({ dateOptions: options().map(o => ({ ...o, myAnswer: null, myBest: false })), canSuggest: false })
    await openNight(fakeApi(noneYet))
    expect(screen.queryByRole('button', { name: /^Rank games/ })).toBeNull()
    expect(screen.getByText('Answer Yes to a date to suggest a game.')).toBeTruthy()
  })

  it('offers no Your dates once every date has passed', async () => {
    const gone = options().map(o => ({ ...o, startsAt: at(2020, 1, 8, 19) }))
    const over = poll({ canRespond: false, canSuggest: false, dateOptions: gone })
    await openNight(fakeApi(over))
    expect(screen.queryByRole('button', { name: 'Your dates' })).toBeNull()
  })

  it.each([
    ['a member who has answered no date', {}],
    ['the organiser', { canEdit: true }],
    ['an admin who has said No to every date', { canEdit: true, dateOptions: options().map(o => ({ ...o, myAnswer: 'no' as const, myBest: false })) }],
  ])('offers Your dates to %s, who cannot rank yet, apart from Pick', async (_who, overrides) => {
    const unanswered = options().map(o => ({ ...o, myAnswer: null, myBest: false }))
    const night = poll({ canRespond: false, canSuggest: false, dateOptions: unanswered, ...overrides })
    await openNight(fakeApi(night))
    expect(button('Your dates')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Rank games/ })).toBeNull()
    expect(screen.queryAllByRole('button', { name: /^Pick / })).toHaveLength(night.canEdit ? 3 : 0)
  })

  it('shares like any night', async () => {
    const share = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, share })
    await openNight(fakeApi())
    press('Share night')
    await waitFor(() => expect(share).toHaveBeenCalled())
    const [data] = share.mock.calls[0] as unknown as [{ title: string; url: string }]
    expect(data.title).toBe('Thursday Games')
    expect(data.url).toContain(`/n/${NIGHT}`)
    vi.unstubAllGlobals()
  })

  it('says a cancelled night had no date picked', async () => {
    render(<Nights player={me} api={fakeApi(poll({ status: 'cancelled', canEdit: false }))} openNightId={NIGHT} />)
    expect(await screen.findByRole('heading', { name: 'This night is cancelled' })).toBeTruthy()
    expect(screen.queryByText(/null|undefined/)).toBeNull()
    expect(screen.getByText('Find a date · The Dice Box')).toBeTruthy()
  })
})

describe('Your dates (S18, FR-DP-2)', () => {
  async function open(api = fakeApi()) {
    await openNight(api)
    press('Your dates')
    await screen.findByRole('heading', { level: 1, name: 'Your dates' })
    return api
  }
  const group = (name: string) => screen.getByRole('group', { name })
  const pressed = (name: string) =>
    ['Yes', 'Maybe', 'No'].filter(
      reply => within(group(name)).getByRole('button', { name: reply }).getAttribute('aria-pressed') === 'true',
    )

  it('starts from my answers and saves all of them, with the one Best for me', async () => {
    const api = await open()
    expect(pressed('Thu 8 Jan, 19:00')).toEqual(['Yes'])
    expect(pressed('Fri 9 Jan, 19:30')).toEqual(['Maybe'])
    expect(pressed('Sun 11 Jan, 14:00')).toEqual(['No'])
    expect(within(group('Thu 8 Jan, 19:00')).getByRole('button', { name: 'Best for me' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(group('Fri 9 Jan, 19:30')).getByRole('button', { name: 'Yes' }))
    fireEvent.click(within(group('Fri 9 Jan, 19:30')).getByRole('button', { name: 'Best for me' }))
    // Only one is Best for me: marking this one moved it off the first.
    expect(within(group('Thu 8 Jan, 19:00')).getByRole('button', { name: 'Best for me' }).getAttribute('aria-pressed')).toBe('false')
    press('Save')
    await waitFor(() =>
      expect(api.saveDateAnswers).toHaveBeenCalledWith(credentials, NIGHT, {
        answers: [
          { optionId: OPT1, answer: 'yes' },
          { optionId: OPT2, answer: 'yes' },
          { optionId: OPT3, answer: 'no' },
        ],
        best: OPT2,
      }),
    )
    expect(await screen.findByText('Dates · 3')).toBeTruthy()
  })

  it('offers Best for me only on a Yes or Maybe, and drops it when the answer becomes No', async () => {
    const api = await open()
    expect(within(group('Sun 11 Jan, 14:00')).queryByRole('button', { name: 'Best for me' })).toBeNull()
    fireEvent.click(within(group('Thu 8 Jan, 19:00')).getByRole('button', { name: 'No' }))
    expect(within(group('Thu 8 Jan, 19:00')).queryByRole('button', { name: 'Best for me' })).toBeNull()
    press('Save')
    await waitFor(() => expect(api.saveDateAnswers).toHaveBeenCalled())
    expect(api.saveDateAnswers.mock.calls[0]![2].best).toBeNull()
  })

  it('leaves an unanswered date out of what it saves', async () => {
    const api = fakeApi(poll({ dateOptions: options().map(o => ({ ...o, myAnswer: null, myBest: false })) }))
    await open(api)
    expect(button('Save').disabled).toBe(true)
    fireEvent.click(within(group('Sun 11 Jan, 14:00')).getByRole('button', { name: 'Maybe' }))
    press('Save')
    await waitFor(() =>
      expect(api.saveDateAnswers).toHaveBeenCalledWith(credentials, NIGHT, {
        answers: [{ optionId: OPT3, answer: 'maybe' }],
        best: null,
      }),
    )
  })

  it('keeps the answers when saving fails, and says so', async () => {
    const api = fakeApi()
    api.saveDateAnswers.mockRejectedValueOnce(new ApiError(500))
    await open(api)
    fireEvent.click(within(group('Fri 9 Jan, 19:30')).getByRole('button', { name: 'No' }))
    press('Save')
    expect(await screen.findByText("Couldn't save. Your changes are still here.")).toBeTruthy()
    expect(pressed('Fri 9 Jan, 19:30')).toEqual(['No'])
  })
})

describe('Pick this date (S19, FR-DP-6)', () => {
  const managing = (overrides: Partial<NightDetail> = {}) => poll({ canEdit: true, ...overrides })

  it('offers Pick on each date to the organiser, and picks it, keeping the location it has', async () => {
    const api = fakeApi(managing())
    await openNight(api)
    expect(screen.getAllByRole('button', { name: /^Pick / })).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Plan tables' })).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: /^Pick / })[0]!)
    const sheet = screen.getByRole('dialog', { name: 'Pick this date' })
    expect(within(sheet).getByText('Thu 8 Jan')).toBeTruthy()
    expect(within(sheet).getByText('19:00')).toBeTruthy()
    expect(within(sheet).getByText('5 yes · 2 maybe')).toBeTruthy()
    expect((screen.getByLabelText('Location') as HTMLInputElement).value).toBe('The Dice Box')
    expect(screen.getByText(/becomes their reply/)).toBeTruthy()
    api.getNight.mockResolvedValue(poll({ status: 'open', startsAt: at(2099, 1, 8, 19), dateOptions: [], canEdit: true }))
    press('Pick')
    await waitFor(() => expect(api.pickDate).toHaveBeenCalledWith(credentials, NIGHT, { optionId: OPT1 }))
    expect(await screen.findByText('Thu 8 Jan · 19:00')).toBeTruthy()
    expect(screen.queryByText('Dates · 3')).toBeNull()
  })

  it('asks for a location when the night has none, and sends it', async () => {
    const api = fakeApi(managing({ location: null }))
    await openNight(api)
    fireEvent.click(screen.getAllByRole('button', { name: /^Pick / })[1]!)
    expect(button('Pick').disabled).toBe(true)
    expect(screen.getByText("Needed to pick the date. Don't enter a home address.")).toBeTruthy()
    type('Location', ' The Dice Box ')
    press('Pick')
    await waitFor(() =>
      expect(api.pickDate).toHaveBeenCalledWith(credentials, NIGHT, { optionId: OPT2, location: 'The Dice Box' }),
    )
  })

  it('sends a changed location, and keeps the sheet open when the pick fails', async () => {
    const api = fakeApi(managing())
    api.pickDate.mockRejectedValueOnce(new ApiError(500))
    await openNight(api)
    fireEvent.click(screen.getAllByRole('button', { name: /^Pick / })[2]!)
    type('Location', "Jim's")
    press('Pick')
    expect(await screen.findByText("Couldn't save. Your changes are still here.")).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Pick this date' })).toBeTruthy()
    press('Pick')
    await waitFor(() => expect(api.pickDate).toHaveBeenCalledTimes(2))
    expect(api.pickDate).toHaveBeenLastCalledWith(credentials, NIGHT, { optionId: OPT3, location: "Jim's" })
  })

  it('offers no Pick on a date that has passed', async () => {
    const stale = options()
    stale[0] = { ...stale[0]!, startsAt: at(2020, 1, 8, 19) }
    await openNight(fakeApi(managing({ dateOptions: stale })))
    expect(screen.getAllByRole('button', { name: /^Pick / })).toHaveLength(2)
  })
})

describe('New night, Find a date (S7, FR-DP-1)', () => {
  async function openForm(api = fakeApi()) {
    render(<Nights player={me} api={api} />)
    await screen.findByRole('list')
    press('New night')
    return api
  }
  const addDate = (date: string, time: string) => {
    press('Add date')
    type('Date', date)
    typeStart(time)
    press('Add')
  }

  it('switches between Set a date and Find a date', async () => {
    await openForm()
    expect(screen.getByRole('radio', { name: 'Set a date', checked: true })).toBeTruthy()
    expect(screen.queryByText(/^Dates · /)).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Find a date' }))
    expect(screen.getByText('Dates · 0')).toBeTruthy()
    expect(screen.getByText("Optional until the date is picked. Don't enter a home address.")).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Set a date' }))
    expect(screen.getByRole('group', { name: 'Start' })).toBeTruthy()
  })

  it('creates a night with 2 to 8 dates, soonest first, and a location only if given', async () => {
    const api = await openForm()
    fireEvent.click(screen.getByRole('radio', { name: 'Find a date' }))
    expect(button('Create').disabled).toBe(true)
    addDate('2099-01-09', '19:30')
    expect(button('Create').disabled).toBe(true)
    addDate('2099-01-08', '19:00')
    expect(screen.getByText('Dates · 2')).toBeTruthy()
    const rows = screen.getAllByRole('button', { name: /^Remove / })
    expect(rows.map(row => row.getAttribute('aria-label'))).toEqual(['Remove Thu 8 Jan, 19:00', 'Remove Fri 9 Jan, 19:30'])
    expect(button('Create').disabled).toBe(false)
    press('Create')
    await waitFor(() => expect(api.createNight).toHaveBeenCalled())
    expect(api.createNight).toHaveBeenCalledWith(credentials, THURSDAY, {
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      dateOptions: [
        { id: expect.stringMatching(/^[0-9a-f-]{36}$/), startsAt: new Date(2099, 0, 8, 19).toISOString() },
        { id: expect.stringMatching(/^[0-9a-f-]{36}$/), startsAt: new Date(2099, 0, 9, 19, 30).toISOString() },
      ],
    })
  })

  it('sends the location when one is typed', async () => {
    const api = await openForm()
    fireEvent.click(screen.getByRole('radio', { name: 'Find a date' }))
    addDate('2099-01-08', '19:00')
    addDate('2099-01-09', '19:00')
    type('Location', ' The Dice Box ')
    press('Create')
    await waitFor(() => expect(api.createNight).toHaveBeenCalled())
    expect(api.createNight.mock.calls[0]![2]).toMatchObject({ location: 'The Dice Box' })
  })

  it('removes a date, refuses one that has passed or is already there, and stops at 8', async () => {
    await openForm()
    fireEvent.click(screen.getByRole('radio', { name: 'Find a date' }))
    addDate('2099-01-08', '19:00')
    press('Add date')
    type('Date', '2099-01-08')
    typeStart('19:00')
    expect(screen.getByText('That date is already in the list.')).toBeTruthy()
    expect(button('Add').disabled).toBe(true)
    type('Date', '2020-01-08')
    expect(screen.getByText('Choose a time that is still to come.')).toBeTruthy()
    expect(button('Add').disabled).toBe(true)
    press('Cancel date')
    for (let day = 9; day <= 15; day++) addDate(`2099-01-${String(day).padStart(2, '0')}`, '19:00')
    expect(screen.getByText('Dates · 8')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add date' })).toBeNull()
    press('Remove Thu 8 Jan, 19:00')
    expect(screen.getByText('Dates · 7')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add date' })).toBeTruthy()
  })
})

describe('Edit night while finding a date (S7, FR-DP-5)', () => {
  async function openEdit(api: FakeApi, dates = 3) {
    await openNight(api, dates)
    press('Edit night')
    return screen.getByRole('dialog', { name: 'Edit night' })
  }
  const managing = (overrides: Partial<NightDetail> = {}) => poll({ canEdit: true, ...overrides })

  it('lists the dates with no Set a date switch, and Cancel night as usual', async () => {
    await openEdit(fakeApi(managing()))
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(3)
    expect(button('Save').disabled).toBe(true)
    expect(button('Cancel night')).toBeTruthy()
  })

  it('sends the whole list, keeping the IDs of the dates that stay', async () => {
    const api = fakeApi(managing())
    await openEdit(api)
    press('Remove Fri 9 Jan, 19:30')
    press('Add date')
    type('Date', '2099-01-12')
    typeStart('18:00')
    press('Add')
    press('Save')
    await waitFor(() => expect(api.replaceDateOptions).toHaveBeenCalled())
    expect(api.replaceDateOptions).toHaveBeenCalledWith(credentials, NIGHT, [
      { id: OPT1, startsAt: at(2099, 1, 8, 19) },
      { id: OPT3, startsAt: at(2099, 1, 11, 14) },
      { id: expect.stringMatching(/^[0-9a-f-]{36}$/), startsAt: at(2099, 1, 12, 18) },
    ])
    expect(api.editNight).not.toHaveBeenCalled()
  })

  it('sends only the location when only it changed', async () => {
    const api = fakeApi(managing({ location: null }))
    await openEdit(api)
    type('Location', "Jim's")
    press('Save')
    await waitFor(() => expect(api.editNight).toHaveBeenCalledWith(credentials, NIGHT, { location: "Jim's" }))
    expect(api.replaceDateOptions).not.toHaveBeenCalled()
  })

  it('cannot go below 2 dates', async () => {
    await openEdit(fakeApi(managing({ dateOptions: options().slice(0, 2) })), 2)
    press('Remove Fri 9 Jan, 19:30')
    expect(button('Save').disabled).toBe(true)
  })
})

describe('I can host (S7, S18, S19, FR-DP-10)', () => {
  /** A poll that takes I can host: Ann and Ben can host the first date, I can host the second. */
  const hosting = (overrides: Partial<NightDetail> = {}) => {
    const [first, second, third] = options()
    return poll({
      hosting: true,
      dateOptions: [
        { ...first!, hosts: 2, myHost: false },
        { ...second!, hosts: 1, myHost: true },
        { ...third!, hosts: 0, myHost: false },
      ],
      ...overrides,
    })
  }
  const managing = () => {
    const night = hosting({ canEdit: true, location: null })
    night.dateOptions[0]!.hostNames = ['Ann L', 'Ben K']
    night.dateOptions[1]!.hostNames = ['Jim B']
    night.dateOptions[2]!.hostNames = []
    return night
  }
  const group = (name: string) => screen.getByRole('group', { name })
  const hostBox = (name: string) => within(group(name)).queryByRole('checkbox', { name: 'I can host' }) as HTMLInputElement | null

  it('is off on a new poll, and sent only when turned on', async () => {
    const api = fakeApi()
    render(<Nights player={me} api={api} />)
    await screen.findByRole('list')
    press('New night')
    expect(screen.queryByRole('checkbox', { name: 'I can host' })).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Find a date' }))
    const box = screen.getByRole('checkbox', { name: 'I can host' }) as HTMLInputElement
    expect(box.checked).toBe(false)
    for (const day of ['08', '09']) {
      press('Add date')
      type('Date', `2099-01-${day}`)
      typeStart('19:00')
      press('Add')
    }
    fireEvent.click(box)
    press('Create')
    await waitFor(() => expect(api.createNight).toHaveBeenCalled())
    expect(api.createNight.mock.calls[0]![2]).toMatchObject({ hosting: true })
  })

  it('is turned on and off on Edit poll', async () => {
    const api = fakeApi(hosting({ canEdit: true }))
    await openNight(api)
    press('Edit night')
    const box = screen.getByRole('checkbox', { name: 'I can host' }) as HTMLInputElement
    expect(box.checked).toBe(true)
    expect(button('Save').disabled).toBe(true)
    fireEvent.click(box)
    press('Save')
    await waitFor(() => expect(api.editNight).toHaveBeenCalledWith(credentials, NIGHT, { hosting: false }))
    expect(api.replaceDateOptions).not.toHaveBeenCalled()
  })

  it('shows how many can host each date, and no names to a member', async () => {
    await openNight(fakeApi(hosting()))
    const dates = within(screen.getByRole('list', { name: 'Dates' })).getAllByRole('listitem')
    expect(dates.map(item => item.textContent)).toEqual([
      'Thu 8 Jan · 19:005 yes · 2 maybe · 3 best · 2 can hostEnough',
      'Fri 9 Jan · 19:302 yes · 3 maybe · 1 best · 1 can host',
      'Sun 11 Jan · 14:003 yes · 1 maybe · 2 best · 0 can hostEnough',
    ])
  })

  it('names the hosts to whoever picks', async () => {
    await openNight(fakeApi(managing()))
    const dates = within(screen.getByRole('list', { name: 'Dates' })).getAllByRole('listitem')
    expect(dates[0]!.textContent).toContain('Can host: Ann L, Ben K')
    expect(dates[2]!.textContent).not.toContain('Can host:')
  })

  it('offers the tick on Your dates only beside a Yes or Maybe, clears it on No, and saves it', async () => {
    const api = fakeApi(hosting())
    await openNight(api)
    press('Your dates')
    await screen.findByRole('heading', { level: 1, name: 'Your dates' })
    expect(hostBox('Thu 8 Jan, 19:00')?.checked).toBe(false)
    expect(hostBox('Fri 9 Jan, 19:30')?.checked).toBe(true)
    expect(hostBox('Sun 11 Jan, 14:00')).toBeNull()
    fireEvent.click(hostBox('Thu 8 Jan, 19:00')!)
    fireEvent.click(within(group('Fri 9 Jan, 19:30')).getByRole('button', { name: 'No' }))
    expect(hostBox('Fri 9 Jan, 19:30')).toBeNull()
    // Back to Maybe: the tick that went with the No does not come back.
    fireEvent.click(within(group('Fri 9 Jan, 19:30')).getByRole('button', { name: 'Maybe' }))
    expect(hostBox('Fri 9 Jan, 19:30')?.checked).toBe(false)
    press('Save')
    await waitFor(() =>
      expect(api.saveDateAnswers).toHaveBeenCalledWith(credentials, NIGHT, {
        answers: [
          { optionId: OPT1, answer: 'yes', canHost: true },
          { optionId: OPT2, answer: 'maybe', canHost: false },
          { optionId: OPT3, answer: 'no', canHost: false },
        ],
        best: OPT1,
      }),
    )
  })

  it('has no tick on Your dates while the poll has I can host off', async () => {
    await openNight(fakeApi())
    press('Your dates')
    await screen.findByRole('heading', { level: 1, name: 'Your dates' })
    expect(screen.queryByRole('checkbox', { name: 'I can host' })).toBeNull()
  })

  it('lists the hosts on Pick this date, and choosing one fills the location, which can still be edited', async () => {
    const api = fakeApi(managing())
    await openNight(api)
    fireEvent.click(screen.getAllByRole('button', { name: /^Pick / })[0]!)
    const sheet = screen.getByRole('dialog', { name: 'Pick this date' })
    const hosts = within(sheet).getByRole('radiogroup', { name: 'Can host' })
    expect(within(hosts).getAllByRole('radio').map(host => host.textContent)).toEqual(['Ann L', 'Ben K'])
    fireEvent.click(within(hosts).getByRole('radio', { name: 'Ben K' }))
    expect((screen.getByLabelText('Location') as HTMLInputElement).value).toBe("Ben K's")
    expect(within(hosts).getByRole('radio', { name: 'Ben K' }).getAttribute('aria-checked')).toBe('true')
    type('Location', "Ben K's flat")
    expect(within(hosts).getByRole('radio', { name: 'Ben K' }).getAttribute('aria-checked')).toBe('false')
    press('Pick')
    await waitFor(() =>
      expect(api.pickDate).toHaveBeenCalledWith(credentials, NIGHT, { optionId: OPT1, location: "Ben K's flat" }),
    )
  })

  it('lists no hosts on a date no one can host, and a typed venue still picks', async () => {
    const api = fakeApi(managing())
    await openNight(api)
    fireEvent.click(screen.getAllByRole('button', { name: /^Pick / })[2]!)
    expect(screen.queryByRole('radiogroup', { name: 'Can host' })).toBeNull()
    type('Location', 'The Dice Box')
    press('Pick')
    await waitFor(() =>
      expect(api.pickDate).toHaveBeenCalledWith(credentials, NIGHT, { optionId: OPT3, location: 'The Dice Box' }),
    )
  })
})

describe('My response while finding a date (S9, FR-DP-3)', () => {
  const mine = (...ids: string[]): MyResponse => ({
    attendance: null,
    ranking: ids.map((gameId, i) => ({ gameId, rank: i + 1, canTeach: false })),
  })

  it('has no attendance control, and saves the ranking alone', async () => {
    const api = fakeApi(poll(), mine())
    await openNight(api)
    press(/^Rank games/)
    await screen.findByRole('heading', { level: 1, name: 'My response' })
    expect(screen.queryByRole('group', { name: 'Your attendance' })).toBeNull()
    press('Rank Brass')
    press('Save')
    await waitFor(() =>
      expect(api.saveMyResponse).toHaveBeenCalledWith(credentials, NIGHT, {
        ranking: [{ gameId: BRASS, rank: 1, canTeach: false }],
      }),
    )
  })

  it('tells someone with no Yes or Maybe that they cannot rank yet', async () => {
    const noneYet = poll({ dateOptions: options().map(o => ({ ...o, myAnswer: 'no' as const, myBest: false })) })
    const api = fakeApi(noneYet, mine())
    await openNight(api)
    expect(screen.queryByRole('button', { name: /^Rank games/ })).toBeNull()
  })
})

describe("Poll dates use the night's time zone (viewed from another zone)", () => {
  // 00:30 on Mon 13 Jul in London (BST) is 19:30 on Sun 12 Jul in New York.
  const LATE = '2099-07-12T23:30:00.000Z'
  const londonPoll = (overrides: Partial<NightDetail> = {}) =>
    poll({
      canEdit: true,
      timeZone: 'Europe/London',
      dateOptions: [option(OPT1, LATE, { myAnswer: 'yes' }), option(OPT2, '2099-07-14T18:00:00.000Z')],
      ...overrides,
    })
  beforeEach(() => {
    vi.stubEnv('TZ', 'America/New_York')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('writes the night list "from" on the night\'s date, not the viewer\'s', async () => {
    const api = fakeApi()
    api.listNights.mockImplementation(async () => [
      summary({ earliestOptionAt: LATE, timeZone: 'Europe/London', answeredAnyDate: true }),
    ])
    render(<Nights player={me} api={api} />)
    const row = (await screen.findAllByRole('button', { name: /Thursday Games/ }))[0]!
    expect(row.textContent).toBe('3 datesThursday GamesFind a date · from Mon 13 Jul')
  })

  it('still reads a list that sends no zone, in the viewer\'s', async () => {
    const api = fakeApi()
    api.listNights.mockImplementation(async () => [summary({ earliestOptionAt: LATE, answeredAnyDate: true })])
    render(<Nights player={me} api={api} />)
    const row = (await screen.findAllByRole('button', { name: /Thursday Games/ }))[0]!
    expect(row.textContent).toBe('3 datesThursday GamesFind a date · from Sun 12 Jul')
  })

  it('lists the options on the night, and Pick this date shows the option, in the night\'s zone', async () => {
    await openNight(fakeApi(londonPoll()), 2)
    expect(screen.getByText('Mon 13 Jul · 00:30')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Pick Mon 13 Jul, 00:30' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pick Mon 13 Jul, 00:30' }))
    const sheet = screen.getByRole('dialog', { name: 'Pick this date' })
    expect(within(sheet).getByText('Mon 13 Jul')).toBeTruthy()
    expect(within(sheet).getByText('00:30')).toBeTruthy()
  })

  it('says once which zone the times are in when the viewer is elsewhere, and not when they are there', async () => {
    await openNight(fakeApi(londonPoll()), 2)
    expect(screen.getByText('Times are in London time.')).toBeTruthy()
    cleanup()
    vi.stubEnv('TZ', 'Europe/London')
    await openNight(fakeApi(londonPoll()), 2)
    expect(screen.queryByText(/^Times are in/)).toBeNull()
  })

  it('lets the organiser change the zone of a poll that is made already, sending only the zone', async () => {
    const api = fakeApi(londonPoll())
    await openNight(api, 2)
    press('Edit night')
    expect((screen.getByLabelText('Time zone') as HTMLSelectElement).value).toBe('Europe/London')
    expect(button('Save').disabled).toBe(true)
    type('Time zone', 'America/New_York')
    // The dates keep the time they were entered at, now in New York.
    expect(within(screen.getByRole('dialog', { name: 'Edit night' })).getByText('Mon 13 Jul · 00:30')).toBeTruthy()
    expect(button('Save').disabled).toBe(false)
    press('Save')
    await waitFor(() => expect(api.editNight).toHaveBeenCalledWith(credentials, NIGHT, { timeZone: 'America/New_York' }))
    expect(api.replaceDateOptions).not.toHaveBeenCalled()
  })

  it('moves the zone first when dates change too, then sends the list the new zone gives', async () => {
    const api = fakeApi(londonPoll())
    await openNight(api, 2)
    press('Edit night')
    type('Time zone', 'America/New_York')
    press('Remove Mon 13 Jul, 00:30')
    // Only one date is left: add one back, entered in New York.
    press('Add date')
    type('Date', '2099-07-20')
    typeStart('19:00')
    press('Add')
    press('Save')
    await waitFor(() => expect(api.replaceDateOptions).toHaveBeenCalled())
    expect(api.editNight.mock.calls[0]![2]).toEqual({ timeZone: 'America/New_York' })
    expect(api.editNight.mock.invocationCallOrder[0]!).toBeLessThan(api.replaceDateOptions.mock.invocationCallOrder[0]!)
    expect(api.replaceDateOptions).toHaveBeenCalledWith(credentials, NIGHT, [
      { id: OPT2, startsAt: '2099-07-14T23:00:00.000Z' },
      { id: expect.stringMatching(/^[0-9a-f-]{36}$/), startsAt: '2099-07-20T23:00:00.000Z' },
    ])
  })

  it('shows Your dates in the night\'s zone', async () => {
    await openNight(fakeApi(londonPoll()), 2)
    press('Your dates')
    expect(await screen.findByRole('group', { name: 'Mon 13 Jul, 00:30' })).toBeTruthy()
  })
})
