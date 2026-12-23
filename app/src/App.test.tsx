import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { GroupDetail, GroupSummary, MyResponse, NightDetail, NightSummary } from '@gameseater/core'
import { ApiError } from './api.ts'
import App from './App.tsx'
import { loadPlayer, savePlayer } from './player.ts'
import { dateCalls, planCalls } from './tables/fixtures.ts'

afterEach(() => {
  cleanup()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

const jim = {
  id: '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
  secret: '0123456789abcdef0123456789abcdef',
  displayName: 'Jim B',
  registered: true,
}

function fakeApi() {
  return {
    registerPlayer: vi.fn(async (c: { id: string }, displayName: string) => ({ id: c.id, displayName })),
    renamePlayer: vi.fn(async (c: { id: string }, displayName: string) => ({ id: c.id, displayName })),
    deletePlayer: vi.fn(async () => undefined),
    listGroups: vi.fn(async () => [] as GroupSummary[]),
    getGroup: vi.fn(async (): Promise<GroupDetail> => thursdayDetail),
    createGroup: vi.fn(async () => ({ group: thursdayDetail, joinCode: CODE })),
    previewInvite: vi.fn(async () => ({ id: GROUP_ID, name: 'Thursday Games', memberNames: ['Jim B', 'Sam K'] })),
    joinGroup: vi.fn(async () => thursdayDetail),
    rotateInvite: vi.fn(async () => ({ group: thursdayDetail, joinCode: CODE })),
    removeMember: vi.fn(async () => thursdayDetail),
    makeAdmin: vi.fn(async () => thursdayDetail),
    leaveGroup: vi.fn(async () => undefined),
    listNights: vi.fn(async () => [] as NightSummary[]),
    getNight: vi.fn(async (): Promise<NightDetail> => night),
    createNight: vi.fn(async () => night),
    editNight: vi.fn(async () => night),
    cancelNight: vi.fn(async () => night),
    deleteNight: vi.fn(async () => undefined),
    listLocations: vi.fn(async () => [] as string[]),
    listGameNames: vi.fn(async () => [] as string[]),
    suggestGame: vi.fn(async () => night),
    editGame: vi.fn(async () => night),
    withdrawGame: vi.fn(async () => night),
    getMyResponse: vi.fn(async (): Promise<MyResponse> => ({ attendance: null, ranking: [] })),
    saveMyResponse: vi.fn(async () => night),
    ...planCalls(),
    ...dateCalls(),
  }
}

const NIGHT_ID = '00000000-0000-4000-8000-000000000201'
const night: NightDetail = {
  id: NIGHT_ID,
  groupId: '00000000-0000-4000-8000-000000000101',
  groupName: 'Thursday Games',
  startsAt: '2099-01-08T19:00:00.000Z',
  location: 'The Dice Box',
  status: 'open',
  dateOptionCount: 0,
  myAttendance: null,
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
}
const GROUP_ID = '00000000-0000-4000-8000-000000000101'
const CODE = 'seedthursdaygame'
const thursdayDetail: GroupDetail = {
  id: GROUP_ID,
  name: 'Thursday Games',
  role: 'member',
  codeIssuedAt: '2026-12-01T00:00:00.000Z',
  members: [
    { id: '00000000-0000-4000-8000-000000000001', displayName: 'Jim B', role: 'admin' },
    { id: jim.id, displayName: 'Sam K', role: 'member' },
  ],
}

/** Opens the app at an invite link. */
function openInvite(fragment: string) {
  window.history.replaceState(null, '', `/join${fragment}`)
}

const tabs = () => screen.getByRole('navigation', { name: 'Tabs' })
const continueButton = () => screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement

/** A Turnstile widget that hands over a token as soon as it renders. */
const turnstile = {
  siteKey: 'site-key',
  load: async () => ({
    render: (_container: HTMLElement, options: { callback: (token: string) => void }) => {
      options.callback('token')
      return 'widget'
    },
    reset: () => {},
    remove: () => {},
  }),
}

describe('App', () => {
  it('starts with onboarding when the device has no player', () => {
    render(<App api={fakeApi()} turnstile={turnstile} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('gameSeater')
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('shows the tabs once registered, starting on Nights', async () => {
    render(<App api={fakeApi()} turnstile={turnstile} />)
    fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'Sam K' } })
    await waitFor(() => expect(continueButton().disabled).toBe(false))
    fireEvent.click(continueButton())
    await waitFor(() => expect(tabs()).toBeTruthy())
    expect(within(tabs()).getAllByRole('button').map(tab => tab.textContent)).toEqual(['Nights', 'Groups', 'Me'])
    expect(within(tabs()).getByRole('button', { name: 'Nights' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nights')
  })

  it('opens Me from the tab bar with the stored name, and keeps a rename', async () => {
    savePlayer(jim)
    render(<App api={fakeApi()} turnstile={turnstile} />)
    fireEvent.click(within(tabs()).getByRole('button', { name: 'Me' }))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Me')
    expect(screen.getByRole('button', { name: /Name/ }).textContent).toContain('Jim B')

    fireEvent.click(screen.getByRole('button', { name: /Name/ }))
    fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'Jim Bee' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Name/ }).textContent).toContain('Jim Bee'))
    expect(loadPlayer()?.displayName).toBe('Jim Bee')
  })

  it('forgets the player on this device after Delete me, and returns to onboarding', async () => {
    savePlayer(jim)
    render(<App api={fakeApi()} turnstile={turnstile} />)
    fireEvent.click(within(tabs()).getByRole('button', { name: 'Me' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete me' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete me' }))
    await waitFor(() => expect(screen.getByLabelText('Your name in the group')).toBeTruthy())
    expect(loadPlayer()).toBeNull()
  })

  describe("when the Worker says the free tier's daily limit is reached", () => {
    const dailyLimit = () => Promise.reject(new ApiError(503, 'daily-limit'))

    it('shows that gameSeater is resting in place of the screen, keeping the tabs, until Try again', async () => {
      savePlayer(jim)
      const api = fakeApi()
      api.renamePlayer.mockImplementationOnce(dailyLimit)
      render(<App api={api} turnstile={turnstile} />)
      fireEvent.click(within(tabs()).getByRole('button', { name: 'Me' }))
      fireEvent.click(screen.getByRole('button', { name: /Name/ }))
      fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'Jim Bee' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByRole('heading', { level: 2, name: 'gameSeater is resting' })).toBeTruthy()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Me')
      expect(tabs()).toBeTruthy()
      expect(screen.getByText(/We hit today's free usage limit\. Everything is saved, and it will work again from/)).toBeTruthy()

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(screen.queryByText('gameSeater is resting')).toBeNull()
      expect(screen.getByRole('button', { name: /Name/ }).textContent).toContain('Jim B')
    })

    it('shows it during onboarding too, and Try again returns to the name, kept', async () => {
      const api = fakeApi()
      api.registerPlayer.mockImplementationOnce(dailyLimit)
      render(<App api={api} turnstile={turnstile} />)
      fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'Sam K' } })
      await waitFor(() => expect(continueButton().disabled).toBe(false))
      fireEvent.click(continueButton())

      expect((await screen.findByRole('heading', { level: 2 })).textContent).toBe('gameSeater is resting')
      expect(screen.queryByRole('navigation')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect((screen.getByLabelText('Your name in the group') as HTMLInputElement).value).toBe('Sam K')
    })
  })

  describe('opened from a night share link', () => {
    const openNight = (id: string) => window.history.replaceState(null, '', `/n/${id}`)

    it('opens the night on the Nights tab, taking its ID out of the address bar', async () => {
      savePlayer(jim)
      const api = fakeApi()
      openNight(NIGHT_ID)
      render(<App api={api} turnstile={turnstile} />)
      expect(await screen.findByText('The Dice Box')).toBeTruthy()
      expect(api.getNight).toHaveBeenCalledWith({ id: jim.id, secret: jim.secret }, NIGHT_ID)
      expect(within(tabs()).getByRole('button', { name: 'Nights' }).getAttribute('aria-current')).toBe('page')
      expect(window.location.pathname).toBe('/')
    })

    it('runs onboarding first for a visitor with no player, then opens the night', async () => {
      const api = fakeApi()
      openNight(NIGHT_ID)
      render(<App api={api} turnstile={turnstile} />)
      expect(api.getNight).not.toHaveBeenCalled()
      fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'Sam K' } })
      await waitFor(() => expect(continueButton().disabled).toBe(false))
      fireEvent.click(continueButton())
      expect(await screen.findByText('The Dice Box')).toBeTruthy()
    })

    it('says the link does not work when the player is not in the group (S16), and leads to their nights', async () => {
      savePlayer(jim)
      const api = fakeApi()
      api.getNight.mockRejectedValueOnce(new ApiError(404, 'not-found'))
      openNight(NIGHT_ID)
      render(<App api={api} turnstile={turnstile} />)
      expect(await screen.findByRole('heading', { name: "This link doesn't work" })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Go to my nights' }))
      expect(await screen.findByRole('heading', { level: 1, name: 'Nights' })).toBeTruthy()
    })

    it('says the same for a link with a malformed ID, without asking the server', async () => {
      savePlayer(jim)
      const api = fakeApi()
      openNight('nonsense')
      render(<App api={api} turnstile={turnstile} />)
      expect(await screen.findByRole('heading', { name: "This link doesn't work" })).toBeTruthy()
      expect(api.getNight).not.toHaveBeenCalled()
    })

    it('shows the list, not the night again, on coming back to the Nights tab', async () => {
      savePlayer(jim)
      openNight(NIGHT_ID)
      render(<App api={fakeApi()} turnstile={turnstile} />)
      await screen.findByText('The Dice Box')
      fireEvent.click(within(tabs()).getByRole('button', { name: 'Me' }))
      fireEvent.click(within(tabs()).getByRole('button', { name: 'Nights' }))
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nights')
    })
  })

  describe('opened from an invite link', () => {
    it('checks the code with the server, takes it out of the address bar, then offers to join (S4)', async () => {
      savePlayer(jim)
      const api = fakeApi()
      openInvite(`#g=${GROUP_ID}&c=${CODE}`)
      render(<App api={api} turnstile={turnstile} />)
      expect(await screen.findByRole('heading', { level: 1, name: 'Thursday Games' })).toBeTruthy()
      expect(screen.getByText('2 members')).toBeTruthy()
      expect(api.previewInvite).toHaveBeenCalledWith({ groupId: GROUP_ID, code: CODE })
      expect(window.location.href).not.toContain(CODE)

      fireEvent.click(screen.getByRole('button', { name: 'Join' }))
      await waitFor(() => expect(within(tabs()).getByRole('button', { name: 'Groups' }).getAttribute('aria-current')).toBe('page'))
      expect(api.joinGroup).toHaveBeenCalledWith({ id: jim.id, secret: jim.secret }, { groupId: GROUP_ID, code: CODE })
      expect(await screen.findByRole('button', { name: /Share invite link/ })).toBeTruthy()
    })

    it('shows that the link no longer works when the server refuses the code (S16), naming no group', async () => {
      savePlayer(jim)
      const api = fakeApi()
      api.previewInvite.mockRejectedValueOnce(new ApiError(404, 'not-found'))
      openInvite(`#g=${GROUP_ID}&c=${CODE}`)
      render(<App api={api} turnstile={turnstile} />)
      expect(await screen.findByRole('heading', { name: 'This invite link no longer works' })).toBeTruthy()
      expect(screen.queryByText(/Thursday/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'OK' }))
      expect(tabs()).toBeTruthy()
    })

    it('shows the same for a link missing its code, without asking the server', async () => {
      const api = fakeApi()
      openInvite(`#g=${GROUP_ID}`)
      render(<App api={api} turnstile={turnstile} />)
      expect(await screen.findByRole('heading', { name: 'This invite link no longer works' })).toBeTruthy()
      expect(api.previewInvite).not.toHaveBeenCalled()
    })

    it("runs onboarding first, warning of a name already in the group, then offers to join", async () => {
      const api = fakeApi()
      openInvite(`#g=${GROUP_ID}&c=${CODE}`)
      render(<App api={api} turnstile={turnstile} />)
      expect(await screen.findByRole('heading', { name: 'Join Thursday Games' })).toBeTruthy()
      fireEvent.change(screen.getByLabelText('Your name in the group'), { target: { value: 'sam k' } })
      await waitFor(() => expect(continueButton().disabled).toBe(false))
      fireEvent.click(continueButton())
      expect(await screen.findByText(/Thursday Games already has a Sam K/)).toBeTruthy()
      fireEvent.click(continueButton())
      expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()
    })

    it('takes an existing member straight to the group', async () => {
      savePlayer(jim)
      const api = fakeApi()
      api.listGroups.mockResolvedValue([{ id: GROUP_ID, name: 'Thursday Games', memberCount: 2, role: 'member' }])
      openInvite(`#g=${GROUP_ID}&c=${CODE}`)
      render(<App api={api} turnstile={turnstile} />)
      expect(await screen.findByRole('heading', { level: 1, name: 'Thursday Games' })).toBeTruthy()
      expect(await screen.findByRole('button', { name: 'Back' })).toBeTruthy()
      expect(api.joinGroup).not.toHaveBeenCalled()
    })
  })
})
