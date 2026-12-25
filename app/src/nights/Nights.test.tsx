import type { NightDetail, NightSummary } from '@gameseater/core'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { nightWhen } from './nightText.ts'
import Nights, { type NightsApi } from './Nights.tsx'
import { dateCalls, planCalls } from '../tables/fixtures.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const me = {
  id: '00000000-0000-4000-8000-000000000001',
  secret: '5eed0000000000000000000000000001',
  displayName: 'Jim B',
  registered: true,
}
const credentials = { id: me.id, secret: me.secret }
const THURSDAY = '00000000-0000-4000-8000-000000000101'
const SUNDAY = '00000000-0000-4000-8000-000000000102'
const NIGHT = '00000000-0000-4000-8000-000000000201'
const OTHER_NIGHT = '00000000-0000-4000-8000-000000000202'

/** A start in the test machine's own zone, so the screen shows the same day and time anywhere. */
const at = (year: number, month: number, day: number, hour: number) =>
  new Date(year, month - 1, day, hour).toISOString()

const thursday: NightSummary = {
  id: NIGHT,
  groupId: THURSDAY,
  groupName: 'Thursday Games',
  startsAt: at(2099, 1, 8, 19),
  location: 'The Dice Box',
  status: 'open',
  dateOptionCount: 0,
  myAttendance: null,
}
const sunday: NightSummary = {
  id: OTHER_NIGHT,
  groupId: SUNDAY,
  groupName: 'Sunday Boardgamers',
  startsAt: at(2099, 1, 11, 14),
  location: "Jim's",
  status: 'cancelled',
  dateOptionCount: 0,
  myAttendance: 'yes',
}
const past: NightSummary = { ...thursday, id: OTHER_NIGHT, startsAt: at(2020, 1, 2, 19) }
const seen = (overrides: Partial<NightDetail> = {}): NightDetail => ({
  ...thursday,
  attendees: [],
  declined: 0,
  suggestions: [],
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

function fakeApi() {
  return {
    listGroups: vi.fn<NightsApi['listGroups']>(async () => [
      { id: SUNDAY, name: 'Sunday Boardgamers', memberCount: 6, role: 'member' },
      { id: THURSDAY, name: 'Thursday Games', memberCount: 9, role: 'admin' },
    ]),
    listNights: vi.fn<NightsApi['listNights']>(async (_credentials, which) =>
      which === 'past' ? [past] : [thursday, sunday],
    ),
    getNight: vi.fn<NightsApi['getNight']>(async () => seen()),
    createNight: vi.fn<NightsApi['createNight']>(async () => seen({ canEdit: true })),
    editNight: vi.fn<NightsApi['editNight']>(async () => seen({ canEdit: true, location: "Jim's" })),
    cancelNight: vi.fn<NightsApi['cancelNight']>(async () => seen({ status: 'cancelled' })),
    deleteNight: vi.fn<NightsApi['deleteNight']>(async () => undefined),
    listLocations: vi.fn<NightsApi['listLocations']>(async () => ['The Dice Box', 'The Cardboard Café']),
    listGameNames: vi.fn<NightsApi['listGameNames']>(async () => []),
    suggestGame: vi.fn<NightsApi['suggestGame']>(async () => seen()),
    editGame: vi.fn<NightsApi['editGame']>(async () => seen()),
    withdrawGame: vi.fn<NightsApi['withdrawGame']>(async () => seen()),
    getMyResponse: vi.fn<NightsApi['getMyResponse']>(async () => ({ attendance: null, ranking: [] })),
    saveMyResponse: vi.fn<NightsApi['saveMyResponse']>(async () => seen()),
    ...planCalls(),
    ...dateCalls(),
  }
}

type FakeApi = ReturnType<typeof fakeApi>

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement
const optionValues = (label: string) => Array.from(select(label).options).map(option => option.value)
/** The Start picker is an hour and a minute, so a phone that ignores `step` still offers 5-minute times. */
const typeStart = (time: string) => {
  const [hour = '', minute = ''] = time.split(':')
  type('Start hour', hour)
  type('Start minute', minute)
}
const FIVES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'))

describe('Nights (S5)', () => {
  it('lists upcoming nights as the server orders them, each with its day, group, time and place', async () => {
    const api = fakeApi()
    render(<Nights player={me} api={api} />)
    const rows = within(await screen.findByRole('list')).getAllByRole('button')
    expect(rows.map(row => row.textContent)).toEqual([
      'Thu8JanThursday Games19:00 · The Dice BoxReply',
      "Sun11JanSunday Boardgamers14:00 · Jim'sCancelled",
    ])
    expect(api.listNights).toHaveBeenCalledWith(credentials, 'upcoming')
    expect(button('Upcoming').getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText(NIGHT)).toBeNull()
  })

  it('shows the player’s own reply to each, and asks for one only where it can still be given', async () => {
    const api = fakeApi()
    const nights = (['yes', 'maybe', 'no', null] as const).flatMap(myAttendance =>
      (['open', 'locked'] as const).map(status => ({ ...thursday, id: crypto.randomUUID(), myAttendance, status })),
    )
    api.listNights.mockResolvedValue(nights)
    render(<Nights player={me} api={api} />)
    /** What each row says after its place. */
    const ends = async () =>
      within(await screen.findByRole('list')).getAllByRole('button').map(row => row.textContent?.split('The Dice Box')[1])
    expect(await ends()).toEqual(['Yes', 'Yes', 'Maybe', 'Maybe', 'No', 'No', 'Reply', ''])
    fireEvent.click(button('Past'))
    await waitFor(async () => expect(await ends()).toEqual(['Yes', 'Yes', 'Maybe', 'Maybe', 'No', 'No', '', '']))
  })

  it('shows past nights, with how long they are kept and no New night', async () => {
    const api = fakeApi()
    render(<Nights player={me} api={api} />)
    await screen.findByRole('list')
    fireEvent.click(button('Past'))
    expect(await screen.findByText('Past nights are kept for 3 months.')).toBeTruthy()
    await waitFor(() => expect(within(screen.getByRole('list')).getAllByRole('button')).toHaveLength(1))
    expect(api.listNights).toHaveBeenLastCalledWith(credentials, 'past')
    expect(screen.queryByRole('button', { name: 'New night' })).toBeNull()
  })

  it('never shows one list’s nights under the other’s heading, however slowly they load', async () => {
    const api = fakeApi()
    let answerUpcoming: (nights: NightSummary[]) => void = () => {}
    api.listNights.mockImplementationOnce(() => new Promise(resolve => (answerUpcoming = resolve)))
    render(<Nights player={me} api={api} />)
    fireEvent.click(button('Past'))
    await screen.findByRole('list')
    answerUpcoming([thursday, sunday])
    await waitFor(() => expect(within(screen.getByRole('list')).getAllByRole('button')).toHaveLength(1))
    expect(screen.queryByText('Sunday Boardgamers')).toBeNull()
  })

  it('says when no night is planned', async () => {
    const api = fakeApi()
    api.listNights.mockResolvedValue([])
    render(<Nights player={me} api={api} />)
    expect(await screen.findByText('No nights planned yet.')).toBeTruthy()
    expect(button('New night')).toBeTruthy()
  })

  it('tells a player in no group to join one, and offers no New night', async () => {
    const api = fakeApi()
    api.listNights.mockResolvedValue([])
    api.listGroups.mockResolvedValue([])
    render(<Nights player={me} api={api} />)
    expect(await screen.findByText(/You're not in a group yet/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'New night' })).toBeNull()
  })

  it('says when the nights could not be loaded', async () => {
    const api = fakeApi()
    api.listNights.mockRejectedValue(new TypeError('offline'))
    render(<Nights player={me} api={api} />)
    expect((await screen.findByRole('status')).textContent).toBe("Couldn't load your nights. Check your connection.")
  })
})

describe('New night (S7)', () => {
  async function openForm(api: FakeApi) {
    render(<Nights player={me} api={api} />)
    await screen.findByRole('list')
    fireEvent.click(button('New night'))
    return screen.getByRole('dialog', { name: 'New night' })
  }

  it('creates a night in the chosen group at the local date and time, then opens it', async () => {
    const api = fakeApi()
    await openForm(api)
    expect(button('Create').disabled).toBe(true)
    type('Group', THURSDAY)
    type('Date', '2099-01-08')
    typeStart('19:30')
    type('Location', ' The Dice Box ')
    expect(screen.getByText('Thu 8 Jan')).toBeTruthy()
    expect(select('Start hour').value).toBe('19')
    expect(select('Start minute').value).toBe('30')
    fireEvent.click(button('Create'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Thursday Games' })).toBeTruthy()
    expect(api.createNight).toHaveBeenCalledWith(credentials, THURSDAY, {
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      startsAt: new Date(2099, 0, 8, 19, 30).toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      location: 'The Dice Box',
    })
  })

  it('starts on a date and time that are still to come, at 19:00', async () => {
    await openForm(fakeApi())
    const date = (screen.getByLabelText('Date') as HTMLInputElement).value
    const time = `${select('Start hour').value}:${select('Start minute').value}`
    expect(time).toBe('19:00')
    expect(new Date(`${date}T${time}`).getTime()).toBeGreaterThan(Date.now())
  })

  it('offers the start as hours 00 to 23 and minutes in steps of 5, labelled for a screen reader', async () => {
    await openForm(fakeApi())
    expect(screen.getByRole('group', { name: 'Start' })).toBeTruthy()
    expect(optionValues('Start hour')).toEqual(Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')))
    expect(optionValues('Start minute')).toEqual(FIVES)
  })

  it('offers each Find a date option the same 5-minute start', async () => {
    await openForm(fakeApi())
    fireEvent.click(screen.getByRole('radio', { name: 'Find a date' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add date' }))
    expect(optionValues('Start minute')).toEqual(FIVES)
    expect(optionValues('Start hour')).toHaveLength(24)
  })

  it('advises against a home address, and offers the group’s past locations as you type', async () => {
    const api = fakeApi()
    await openForm(api)
    type('Group', THURSDAY)
    expect(screen.getByText("Don't enter a home address.")).toBeTruthy()
    expect((screen.getByLabelText('Location') as HTMLInputElement).placeholder).toBe("Venue, or e.g. Jim's")
    expect(screen.queryByRole('list', { name: 'Previous locations' })).toBeNull()
    type('Location', 'The')
    const offered = await screen.findByRole('list', { name: 'Previous locations' })
    expect(api.listLocations).toHaveBeenLastCalledWith(credentials, THURSDAY, 'The')
    fireEvent.click(within(offered).getByRole('button', { name: 'The Cardboard Café' }))
    expect((screen.getByLabelText('Location') as HTMLInputElement).value).toBe('The Cardboard Café')
    expect(screen.queryByRole('list', { name: 'Previous locations' })).toBeNull()
  })

  it('will not create a night that has already started, and says why', async () => {
    await openForm(fakeApi())
    type('Location', 'The Dice Box')
    expect(button('Create').disabled).toBe(false)
    type('Date', '2020-01-08')
    expect(button('Create').disabled).toBe(true)
    expect(screen.getByText('Choose a time that is still to come.')).toBeTruthy()
  })

  it('keeps what was typed when saving fails, and retries with the same night ID', async () => {
    const api = fakeApi()
    api.createNight.mockRejectedValueOnce(new TypeError('offline'))
    await openForm(api)
    type('Location', 'The Dice Box')
    fireEvent.click(button('Create'))
    expect(await screen.findByText("Couldn't save. Your changes are still here.")).toBeTruthy()
    fireEvent.click(button('Create'))
    await waitFor(() => expect(api.createNight).toHaveBeenCalledTimes(2))
    const [first, second] = api.createNight.mock.calls
    expect(second?.[2].id).toBe(first?.[2].id)
  })
})

describe('Night (S6)', () => {
  async function openNight(api: FakeApi) {
    render(<Nights player={me} api={api} openNightId={NIGHT} />)
    await screen.findByText('Thu 8 Jan · 19:00')
  }

  it('shows the group, date, time and place, and offers another member nothing to change', async () => {
    await openNight(fakeApi())
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Thursday Games')
    expect(screen.getByText('The Dice Box')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Edit night' })).toBeNull()
  })

  it('goes back to the list', async () => {
    await openNight(fakeApi())
    fireEvent.click(button('Back'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Nights' })).toBeTruthy()
  })

  it('shares the deep link with the share sheet, or copies it where there is none', async () => {
    const link = `${window.location.origin}/n/${NIGHT}`
    const share = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, share })
    await openNight(fakeApi())
    fireEvent.click(button('Share night'))
    await waitFor(() => expect(share).toHaveBeenCalledWith({ title: 'Thursday Games', url: link }))
    cleanup()

    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } })
    await openNight(fakeApi())
    fireEvent.click(button('Share night'))
    expect((await screen.findByRole('status')).textContent).toBe('Copied. Paste it into your group chat.')
    expect(writeText).toHaveBeenCalledWith(link)
  })

  it('lets whoever manages the night edit it', async () => {
    const api = fakeApi()
    api.getNight.mockResolvedValue(seen({ canEdit: true }))
    await openNight(api)
    fireEvent.click(button('Edit night'))
    expect(screen.getByRole('dialog', { name: 'Edit night' })).toBeTruthy()
    expect(screen.queryByLabelText('Group')).toBeNull()
    expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe('2099-01-08')
    expect(select('Start hour').value).toBe('19')
    expect(select('Start minute').value).toBe('00')
    expect(button('Save').disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Delete night' })).toBeNull()
    type('Location', "Jim's")
    fireEvent.click(button('Save'))
    expect(await screen.findByText("Jim's")).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.editNight).toHaveBeenCalledWith(credentials, NIGHT, { startsAt: thursday.startsAt, location: "Jim's" })
  })

  it('shows an existing start that is not on a 5-minute mark, keeps it when unchanged, and drops it once another minute is chosen', async () => {
    const api = fakeApi()
    const odd = new Date(2099, 0, 8, 19, 7).toISOString()
    api.getNight.mockResolvedValue(seen({ canEdit: true, startsAt: odd }))
    render(<Nights player={me} api={api} openNightId={NIGHT} />)
    await screen.findByText('Thu 8 Jan · 19:07')
    fireEvent.click(button('Edit night'))
    expect(select('Start minute').value).toBe('07')
    expect(optionValues('Start minute')).toEqual(['00', '05', '07', '10', ...FIVES.slice(3)])
    type('Location', "Jim's")
    fireEvent.click(button('Save'))
    await waitFor(() => expect(api.editNight).toHaveBeenCalledWith(credentials, NIGHT, { startsAt: odd, location: "Jim's" }))
  })

  it('moves an off-mark start to the chosen 5-minute mark and no longer offers the old minute', async () => {
    const api = fakeApi()
    api.getNight.mockResolvedValue(seen({ canEdit: true, startsAt: new Date(2099, 0, 8, 19, 7).toISOString() }))
    render(<Nights player={me} api={api} openNightId={NIGHT} />)
    await screen.findByText('Thu 8 Jan · 19:07')
    fireEvent.click(button('Edit night'))
    type('Start minute', '10')
    expect(optionValues('Start minute')).toEqual(FIVES)
    fireEvent.click(button('Save'))
    await waitFor(() =>
      expect(api.editNight).toHaveBeenCalledWith(credentials, NIGHT, {
        startsAt: new Date(2099, 0, 8, 19, 10).toISOString(),
        location: 'The Dice Box',
      }),
    )
  })

  it('cancels after asking, and then shows the night as cancelled with nothing to do', async () => {
    const api = fakeApi()
    api.getNight.mockResolvedValue(seen({ canEdit: true }))
    await openNight(api)
    fireEvent.click(button('Edit night'))
    fireEvent.click(button('Cancel night'))
    let confirm = screen.getByRole('dialog', { name: 'Cancel this night?' })
    expect(within(confirm).getByText("Everyone in Thursday Games will see it's cancelled.")).toBeTruthy()
    fireEvent.click(within(confirm).getByRole('button', { name: 'Keep night' }))
    expect(api.cancelNight).not.toHaveBeenCalled()

    fireEvent.click(button('Cancel night'))
    confirm = screen.getByRole('dialog', { name: 'Cancel this night?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel night' }))
    expect(await screen.findByRole('heading', { name: 'This night is cancelled' })).toBeTruthy()
    expect(api.cancelNight).toHaveBeenCalledWith(credentials, NIGHT)
    expect(screen.getByText('Thu 8 Jan · 19:00 · The Dice Box')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Share night' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit night' })).toBeNull()
  })

  it('lets a group admin delete the night after asking, and returns to the list', async () => {
    const api = fakeApi()
    api.getNight.mockResolvedValue(seen({ canEdit: true, canDelete: true }))
    await openNight(api)
    fireEvent.click(button('Edit night'))
    fireEvent.click(button('Delete night'))
    const confirm = screen.getByRole('dialog', { name: 'Delete this night?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete night' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Nights' })).toBeTruthy()
    expect(api.deleteNight).toHaveBeenCalledWith(credentials, NIGHT)
  })

  describe('a cancelled night', () => {
    const cancelled = (overrides: Partial<NightDetail> = {}) =>
      seen({ status: 'cancelled', canEdit: false, ...overrides })

    it('lets a group admin delete it after asking, and returns to the list', async () => {
      const api = fakeApi()
      api.getNight.mockResolvedValue(cancelled({ canDelete: true }))
      render(<Nights player={me} api={api} openNightId={NIGHT} />)
      await screen.findByRole('heading', { name: 'This night is cancelled' })
      expect(screen.queryByRole('button', { name: 'Edit night' })).toBeNull()
      fireEvent.click(button('Delete night'))
      let confirm = screen.getByRole('dialog', { name: 'Delete this night?' })
      expect(within(confirm).getByText("Removes it for everyone in Thursday Games. This can't be undone.")).toBeTruthy()
      fireEvent.click(within(confirm).getByRole('button', { name: 'Keep night' }))
      expect(api.deleteNight).not.toHaveBeenCalled()

      fireEvent.click(button('Delete night'))
      confirm = screen.getByRole('dialog', { name: 'Delete this night?' })
      fireEvent.click(within(confirm).getByRole('button', { name: 'Delete night' }))
      expect(await screen.findByRole('heading', { level: 1, name: 'Nights' })).toBeTruthy()
      expect(api.deleteNight).toHaveBeenCalledWith(credentials, NIGHT)
    })

    it('says so and stays when the delete fails', async () => {
      const api = fakeApi()
      api.getNight.mockResolvedValue(cancelled({ canDelete: true }))
      api.deleteNight.mockRejectedValue(new TypeError('offline'))
      render(<Nights player={me} api={api} openNightId={NIGHT} />)
      await screen.findByRole('heading', { name: 'This night is cancelled' })
      fireEvent.click(button('Delete night'))
      const confirm = screen.getByRole('dialog', { name: 'Delete this night?' })
      fireEvent.click(within(confirm).getByRole('button', { name: 'Delete night' }))
      expect(await within(confirm).findByText("Couldn't save. Try again.")).toBeTruthy()
      expect(screen.getByRole('heading', { name: 'This night is cancelled' })).toBeTruthy()
    })

    it('offers a member, or an organiser who is not an admin, nothing to do', async () => {
      const api = fakeApi()
      api.getNight.mockResolvedValue(cancelled({ canDelete: false }))
      render(<Nights player={me} api={api} openNightId={NIGHT} />)
      await screen.findByRole('heading', { name: 'This night is cancelled' })
      expect(screen.queryByRole('button', { name: 'Delete night' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Edit night' })).toBeNull()
    })
  })

  it('shows that a link does not work when the server gives no such night, naming nothing', async () => {
    const api = fakeApi()
    api.getNight.mockRejectedValue(new ApiError(404, 'not-found'))
    render(<Nights player={me} api={api} openNightId={NIGHT} />)
    expect(await screen.findByRole('heading', { name: "This link doesn't work" })).toBeTruthy()
    expect(screen.queryByText(/Thursday|Dice/)).toBeNull()
    fireEvent.click(button('Go to my nights'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Nights' })).toBeTruthy()
  })

  it('blames the connection, not the link, for any other failure', async () => {
    const api = fakeApi()
    api.getNight.mockRejectedValue(new TypeError('offline'))
    render(<Nights player={me} api={api} openNightId={NIGHT} />)
    expect((await screen.findByRole('status')).textContent).toBe("Couldn't load this night. Check your connection.")
    expect(screen.queryByText("This link doesn't work")).toBeNull()
  })
})

describe("Every time uses the night's time zone (NFR-12)", () => {
  // 00:30 on Thu 8 Jan in London is 19:30 on Wed 7 Jan in New York.
  const LONDON = { startsAt: '2099-01-08T00:30:00.000Z', timeZone: 'Europe/London' }
  beforeEach(() => {
    vi.stubEnv('TZ', 'America/New_York')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('writes the night in the list at its own time, and names the zone when the viewer is elsewhere', async () => {
    const api = fakeApi()
    api.listNights.mockImplementation(async () => [{ ...thursday, ...LONDON }])
    render(<Nights player={me} api={api} />)
    const row = (await screen.findAllByRole('button', { name: /Thursday Games/ }))[0]!
    expect(row.textContent).toBe('Thu8JanThursday Games00:30 London time · The Dice BoxReply')
  })

  it('leaves the zone out when the viewer is in it', async () => {
    vi.stubEnv('TZ', 'Europe/London')
    const api = fakeApi()
    api.listNights.mockImplementation(async () => [{ ...thursday, ...LONDON }])
    render(<Nights player={me} api={api} />)
    const row = (await screen.findAllByRole('button', { name: /Thursday Games/ }))[0]!
    expect(row.textContent).toBe('Thu8JanThursday Games00:30 · The Dice BoxReply')
  })

  it('writes the night itself at its own time, with the zone beside it', async () => {
    const api = fakeApi()
    api.getNight.mockResolvedValue(seen(LONDON))
    render(<Nights player={me} api={api} openNightId={NIGHT} />)
    expect(await screen.findByText('Thu 8 Jan · 00:30 London time')).toBeTruthy()
  })

  it('writes a cancelled night at its own time too', async () => {
    const api = fakeApi()
    api.getNight.mockResolvedValue(seen({ ...LONDON, status: 'cancelled' }))
    render(<Nights player={me} api={api} openNightId={NIGHT} />)
    expect((await screen.findByText(/Thu 8 Jan · 00:30/)).textContent).toContain('London time')
  })

  it('names the day of a night in its own zone for every screen that shows one, and in the viewer’s when it has none', () => {
    expect(nightWhen({ startsAt: LONDON.startsAt, timeZone: LONDON.timeZone })).toMatchObject({
      date: 'Thu 8 Jan',
      time: '00:30',
    })
    expect(nightWhen({ startsAt: LONDON.startsAt })).toMatchObject({ date: 'Wed 7 Jan', time: '19:30' })
  })

  describe('New night', () => {
    async function openForm(api: FakeApi) {
      render(<Nights player={me} api={api} />)
      await screen.findByRole('list')
      fireEvent.click(button('New night'))
    }

    it("offers the phone's zone, among the zones the browser lists", async () => {
      await openForm(fakeApi())
      expect(select('Time zone').value).toBe('America/New_York')
      expect(optionValues('Time zone')).toContain('Europe/Lisbon')
    })

    it('still offers the phone’s zone when the browser does not list it', async () => {
      vi.stubEnv('TZ', 'Asia/Calcutta')
      await openForm(fakeApi())
      expect(optionValues('Time zone')).toContain(select('Time zone').value)
    })

    it('reads the start in the zone chosen, whatever the phone’s: 19:00 in Lisbon is stored as 19:00 Lisbon', async () => {
      const api = fakeApi()
      await openForm(api)
      type('Group', THURSDAY)
      type('Time zone', 'Europe/Lisbon')
      type('Date', '2099-07-08')
      typeStart('19:00')
      type('Location', 'The Dice Box')
      fireEvent.click(button('Create'))
      await waitFor(() => expect(api.createNight).toHaveBeenCalled())
      expect(api.createNight).toHaveBeenCalledWith(credentials, THURSDAY, {
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        // Lisbon is an hour ahead of UTC in July.
        startsAt: '2099-07-08T18:00:00.000Z',
        timeZone: 'Europe/Lisbon',
        location: 'The Dice Box',
      })
    })

    it('judges whether the start has passed in the chosen zone', async () => {
      await openForm(fakeApi())
      type('Date', '2020-01-08')
      expect(screen.getByText('Choose a time that is still to come.')).toBeTruthy()
    })

    it('asks for it again on Find a date, and reads each date in the zone chosen', async () => {
      const api = fakeApi()
      await openForm(api)
      type('Group', THURSDAY)
      fireEvent.click(screen.getByRole('radio', { name: 'Find a date' }))
      expect(select('Time zone').value).toBe('America/New_York')
      type('Time zone', 'Europe/Lisbon')
      for (const day of ['08', '09']) {
        fireEvent.click(button('Add date'))
        type('Date', `2099-07-${day}`)
        typeStart('19:00')
        fireEvent.click(button('Add'))
      }
      expect(screen.getByText('Wed 8 Jul · 19:00')).toBeTruthy()
      fireEvent.click(button('Create'))
      await waitFor(() => expect(api.createNight).toHaveBeenCalled())
      const body = api.createNight.mock.calls[0]![2]
      expect(body).toMatchObject({ timeZone: 'Europe/Lisbon' })
      expect('dateOptions' in body && body.dateOptions.map(({ startsAt }) => startsAt)).toEqual([
        '2099-07-08T18:00:00.000Z',
        '2099-07-09T18:00:00.000Z',
      ])
    })

    it('keeps the local time of the dates already added when the zone is changed', async () => {
      const api = fakeApi()
      await openForm(api)
      type('Group', THURSDAY)
      fireEvent.click(screen.getByRole('radio', { name: 'Find a date' }))
      for (const day of ['08', '09']) {
        fireEvent.click(button('Add date'))
        type('Date', `2099-07-${day}`)
        typeStart('19:00')
        fireEvent.click(button('Add'))
      }
      type('Time zone', 'Europe/Lisbon')
      expect(screen.getByText('Wed 8 Jul · 19:00')).toBeTruthy()
      fireEvent.click(button('Create'))
      await waitFor(() => expect(api.createNight).toHaveBeenCalled())
      const body = api.createNight.mock.calls[0]![2]
      expect('dateOptions' in body && body.dateOptions.map(({ startsAt }) => startsAt)).toEqual([
        '2099-07-08T18:00:00.000Z',
        '2099-07-09T18:00:00.000Z',
      ])
    })
  })

  describe('Edit night', () => {
    // 19:00 on Fri 8 Jan 2100 in London, shown in the form as 19:00 whatever the phone's zone.
    const evening = { startsAt: '2100-01-08T19:00:00.000Z', timeZone: 'Europe/London' }
    async function openEdit(api: FakeApi) {
      api.getNight.mockResolvedValue(seen({ canEdit: true, ...evening }))
      render(<Nights player={me} api={api} openNightId={NIGHT} />)
      await screen.findByText(/19:00/)
      fireEvent.click(button('Edit night'))
    }

    it('shows the date and time as they are in the night’s zone, and the zone', async () => {
      await openEdit(fakeApi())
      expect(select('Time zone').value).toBe('Europe/London')
      expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe('2100-01-08')
      expect(select('Start hour').value).toBe('19')
      expect(select('Start minute').value).toBe('00')
      expect(button('Save').disabled).toBe(true)
    })

    it('keeps the date and time entered when the zone changes, so they now mean that zone', async () => {
      const api = fakeApi()
      await openEdit(api)
      type('Time zone', 'Asia/Tokyo')
      expect(select('Start hour').value).toBe('19')
      expect(button('Save').disabled).toBe(false)
      fireEvent.click(button('Save'))
      await waitFor(() => expect(api.editNight).toHaveBeenCalled())
      expect(api.editNight).toHaveBeenCalledWith(credentials, NIGHT, {
        // 19:00 in Tokyo, nine hours ahead of UTC.
        startsAt: '2100-01-08T10:00:00.000Z',
        timeZone: 'Asia/Tokyo',
        location: 'The Dice Box',
      })
    })

    it('sends no zone when it is not changed', async () => {
      const api = fakeApi()
      await openEdit(api)
      type('Location', "Jim's")
      fireEvent.click(button('Save'))
      await waitFor(() => expect(api.editNight).toHaveBeenCalled())
      expect(api.editNight).toHaveBeenCalledWith(credentials, NIGHT, { startsAt: evening.startsAt, location: "Jim's" })
    })
  })
})
