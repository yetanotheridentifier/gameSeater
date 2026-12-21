import type { NightDetail, NightResponses, Planning, PlanTable, TwoStageResult } from '@gameseater/core'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import type { NightsApi } from '../nights/Nights.tsx'
import { BRASS, CASCADIA, drafted, locked, me, night, NIGHT, playerNamed, published, responses, seat } from './fixtures.ts'
import PlanTables from './PlanTables.tsx'

/** S10, planning: lock, plan, move players and publish (FR-TP-1 to 4). The solver itself is tested in core and e2e. */

afterEach(cleanup)

const credentials = { id: me.id, secret: me.secret }

/** What the solver answers for the designs' night: Maybes apart from the Yes players. */
const solved: TwoStageResult = {
  status: 'optimal',
  plan: {
    tables: [seat(BRASS, 'Jim B', 'Sam K', 'Alex P', 'Priya R'), seat(CASCADIA, 'Chris T', 'Dan W')],
    score: { rankSum: 8, deviation: 1, unrankedSeats: 0, total: 9.5 },
  },
  maybes: { tables: [seat(CASCADIA, 'Ellie M')], unseated: [playerNamed('Fran O')], rankSum: 1 },
  warnings: [],
}

/** A server that remembers what is locked, saved and published. */
function setup({
  shown = night(),
  replies = responses,
  plan = null,
}: { shown?: NightDetail; replies?: NightResponses; plan?: Planning['plan'] } = {}) {
  const now = { night: shown, replies, plan }
  const planning = (): Planning => ({ notReplied: ['Gus L', 'Hana J'], plan: now.plan })
  const api = {
    getNight: vi.fn<NightsApi['getNight']>(async () => now.night),
    getResponses: vi.fn<NightsApi['getResponses']>(async () => now.replies),
    getPlanning: vi.fn<NightsApi['getPlanning']>(async () => planning()),
    getPlan: vi.fn<NightsApi['getPlan']>(async () => published),
    lockNight: vi.fn<NightsApi['lockNight']>(async (_, __, lock) => {
      now.night = lock ? locked() : night()
      if (!lock) now.plan = null
      return now.night
    }),
    savePlan: vi.fn<NightsApi['savePlan']>(async (_, __, { tables, publish }) => {
      now.plan = { tables, published: publish ? tables : (now.plan?.published ?? null) }
      return planning()
    }),
  }
  const solve = vi.fn(async () => ({ result: solved, ms: 1 }))
  const onClose = vi.fn()
  render(<PlanTables player={me} nightId={NIGHT} api={api} solve={solve} onClose={onClose} />)
  return { api, solve, onClose, now }
}
const draft = { shown: locked(), plan: { tables: drafted, published: null } }
const live = { shown: locked({ tablesPublished: true }), plan: { tables: drafted, published: drafted } }

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const press = (name: string | RegExp) => fireEvent.click(button(name))
const title = (name: string) => screen.findByRole('heading', { level: 1, name })
const card = (name: string) => within(screen.getByRole('region', { name }))
const rows = (name: string) => card(name).getAllByRole('button').map(row => row.textContent)
const dialog = () => within(screen.getByRole('dialog'))
/** Moves a player as a person would: their row, then the choice in the sheet. */
function move(name: string, to: string) {
  press(new RegExp(`^Move ${name}`))
  fireEvent.click(dialog().getByRole('button', { name: new RegExp(`^${to}`) }))
}
const savedTables = (api: { savePlan: ReturnType<typeof vi.fn> }): PlanTable[][] =>
  api.savePlan.mock.calls.map(call => (call[2] as { tables: PlanTable[] }).tables)

describe('before locking', () => {
  it('shows who has replied, then locks, plans from the replies as locked, and saves the draft', async () => {
    const { api, solve, now } = setup({ replies: responses.slice(0, 7) })
    await title('Plan tables')
    expect(screen.getByText('Thursday Games · Thu 8 Jan')).toBeTruthy()
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Coming6Jim B, Sam K, Alex P, Priya R, Chris T, Dan W',
      'Maybe1Ellie M',
      'Not replied2Gus L, Hana J',
    ])
    expect(screen.getByText('Locking stops changes to responses. You can unlock later.')).toBeTruthy()
    // Fran replies between the screen loading and the lock.
    now.replies = responses
    press('Lock and plan')
    await screen.findByText('Responses locked')
    expect(api.lockNight.mock.calls).toEqual([[credentials, NIGHT, true]])
    const [input] = solve.mock.calls[0] as unknown as [{ players: { id: string }[] }]
    expect(input.players.map(({ id }) => id)).toContain(playerNamed('Fran O'))
    await waitFor(() => expect(savedTables(api)).toEqual([drafted]))
    expect(api.savePlan.mock.calls[0]?.[2].publish).toBe(false)
  })

  it.each([
    ['nobody has said Yes', { replies: responses.slice(6) }, 'Nobody has said Yes yet.'],
    ['there are no games', { shown: night({ suggestions: [] }) }, 'No games have been suggested yet.'],
  ])('cannot plan when %s, and says why', async (_, state, reason) => {
    setup(state)
    await title('Plan tables')
    expect(button('Lock and plan').disabled).toBe(true)
    expect(screen.getByText(reason)).toBeTruthy()
  })

  it('stays locked with a way to try again when the solver fails, and to unlock', async () => {
    const { api, solve } = setup()
    await title('Plan tables')
    solve.mockRejectedValueOnce(new Error('worker'))
    press('Lock and plan')
    expect(await screen.findByText("Couldn't make a plan. Check your connection and try again.")).toBeTruthy()
    expect(screen.getByText('Responses locked')).toBeTruthy()
    expect(button('Unlock')).toBeTruthy()
    press('Plan the tables')
    await title('Tables')
    expect(api.lockNight).toHaveBeenCalledOnce()
  })

  it('says when the lock itself fails', async () => {
    const { api, solve } = setup()
    await title('Plan tables')
    api.lockNight.mockRejectedValueOnce(new Error('offline'))
    press('Lock and plan')
    expect(await screen.findByText("Couldn't lock responses. Try again.")).toBeTruthy()
    expect(solve).not.toHaveBeenCalled()
  })

  it('says when it cannot load', async () => {
    const getNight = async () => Promise.reject(new Error('offline'))
    const api = { getNight, getResponses: vi.fn(), getPlanning: vi.fn(), getPlan: vi.fn(), lockNight: vi.fn(), savePlan: vi.fn() }
    render(<PlanTables player={me} nightId={NIGHT} api={api} solve={vi.fn()} onClose={() => {}} />)
    expect(await screen.findByText("Couldn't load the plan. Check your connection.")).toBeTruthy()
  })
})

describe('a draft', () => {
  it('shows each table’s game, players, teacher and picks, the Maybes, and who has no seat', async () => {
    setup(draft)
    await title('Tables')
    expect(screen.getByText('4 got their 1st choice, 2 their 2nd.')).toBeTruthy()
    expect(screen.getByText('Tap a player to move them.')).toBeTruthy()
    expect(card('Table 1: Brass: Birmingham').getByText('4 players · best 4')).toBeTruthy()
    expect(rows('Table 1: Brass: Birmingham')).toEqual(['Jim BYouTeaching1st', 'Sam K1st', 'Alex P2nd', 'Priya R1st'])
    expect(rows('Table 2: Cascadia')).toEqual(['Chris TTeaching1st', 'Dan W2nd', 'Ellie MMaybe · if coming1st'])
    expect(rows('Not seated')).toEqual(['Fran OMaybe'])
    expect(card('Not seated').getByText('No running game they ranked has a free seat. Tap to place them.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(button('Publish to the group').disabled).toBe(false)
  })

  it('re-scores and re-checks a move at once, blocks publishing out of range, and saves each move', async () => {
    const { api } = setup(draft)
    await title('Tables')
    move('Dan W', 'Brass')
    expect(screen.getByRole('alert').textContent).toBe('2 tables are outside their player range. Fix them to publish.')
    expect(screen.getByText('5 got their 1st choice, 1 their 2nd.')).toBeTruthy()
    expect(card('Table 1: Brass: Birmingham').getByText('5 players, max 4')).toBeTruthy()
    expect(card('Table 2: Cascadia').getByText('Only 1 confirmed player, min 2')).toBeTruthy()
    expect(card('Table 2: Cascadia').getByText('2 players · best 3 · 1 maybe')).toBeTruthy()
    expect(button('Publish to the group').disabled).toBe(true)
    // For a screen reader and the keyboard: what happened, and the focus where the player went.
    expect(screen.getByTestId('announcement').textContent).toBe('Dan W is now at Brass: Birmingham. 5 players, max 4.')
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Dan W1st'))

    move('Alex P', 'Cascadia')
    expect(rows('Table 2: Cascadia')).toEqual(['Chris TTeaching1st', 'Alex PNot ranked', 'Ellie MMaybe · if coming1st'])
    expect(screen.queryByRole('alert')).toBeNull()
    expect(button('Publish to the group').disabled).toBe(false)
    await waitFor(() =>
      expect(savedTables(api).at(-1)).toEqual([
        seat(BRASS, 'Jim B', 'Sam K', 'Priya R', 'Dan W'),
        seat(CASCADIA, 'Chris T', 'Alex P', 'Ellie M'),
      ]),
    )
    expect(api.savePlan.mock.calls.every(([, , { publish }]) => !publish)).toBe(true)
    expect(new Set(api.savePlan.mock.calls.map(([, , { id }]) => id)).size).toBe(api.savePlan.mock.calls.length)
  })

  it('warns of a table with no teacher, and still lets it be published', async () => {
    setup(draft)
    await title('Tables')
    move('Chris T', 'Not seated')
    move('Sam K', 'Cascadia')
    expect(screen.getByRole('alert').textContent).toBe('Cascadia has no teacher. You can publish; players will see this.')
    expect(card('Table 2: Cascadia').getByText('No teacher')).toBeTruthy()
    // Chris said Yes and could take a free seat, so the card does not say there is none.
    expect(rows('Not seated')).toEqual(['Chris T', 'Fran OMaybe'])
    expect(card('Not seated').getByText('Tap to place them.')).toBeTruthy()
    expect(button('Publish to the group').disabled).toBe(false)
  })

  it('seats someone at a game that was not running, and closes the sheet on Cancel with the focus back', async () => {
    const { api } = setup(draft)
    await title('Tables')
    press(/^Move Fran O/)
    expect(dialog().getByRole('heading', { name: 'Move Fran O' })).toBeTruthy()
    expect(dialog().getByText("Shows Fran's pick and what changes")).toBeTruthy()
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Fran OMaybe'))
    expect(api.savePlan).not.toHaveBeenCalled()
    move('Fran O', 'Ark Nova')
    expect(rows('Table 3: Ark Nova')).toEqual(['Fran OMaybe · if coming1st'])
    expect(screen.getByRole('alert').textContent).toBe('1 table is outside its player range. Fix it to publish.')
  })

  it('cannot be published with nobody seated', async () => {
    setup({ shown: locked(), plan: { tables: [], published: null } })
    await title('Tables')
    expect(button('Publish to the group').disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toBe('Nobody has a seat. Seat players to publish.')
  })

  it('plans again from the start only once asked, since that undoes moves', async () => {
    const { solve } = setup({ shown: locked(), plan: { tables: [seat(CASCADIA, 'Chris T', 'Jim B')], published: null } })
    await title('Tables')
    press('Plan again')
    expect(solve).not.toHaveBeenCalled()
    fireEvent.click(dialog().getByRole('button', { name: 'Plan again' }))
    await waitFor(() => expect(rows('Table 1: Brass: Birmingham')).toHaveLength(4))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('saves one plan at a time, and only the newest of those made meanwhile', async () => {
    const { api } = setup(draft)
    await title('Tables')
    let answer: (planning: Planning) => void = () => {}
    api.savePlan.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    move('Fran O', 'Brass')
    move('Fran O', 'Cascadia')
    move('Fran O', 'Not seated')
    expect(api.savePlan).toHaveBeenCalledOnce()
    answer({ notReplied: [], plan: { tables: [], published: null } })
    await waitFor(() => expect(api.savePlan).toHaveBeenCalledTimes(2))
    expect(savedTables(api).at(-1)).toEqual(drafted)
    // An answer to an older save never replaces what is on the screen.
    expect(rows('Table 1: Brass: Birmingham')).toHaveLength(4)
  })

  it('keeps moves a failed save could not store, retries the same save, and asks before leaving without them', async () => {
    const { api, onClose } = setup(draft)
    await title('Tables')
    api.savePlan.mockRejectedValueOnce(new Error('offline'))
    move('Fran O', 'Cascadia')
    expect(await screen.findByText("Couldn't save. Your changes are still here.")).toBeTruthy()
    press('Back')
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }))
    press('Try again')
    await waitFor(() => expect(screen.queryByText("Couldn't save. Your changes are still here.")).toBeNull())
    const [first, second] = api.savePlan.mock.calls
    expect(second?.[2]).toEqual(first?.[2])
    press('Back')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('leaves out anyone who has gone since it was saved, and says so', async () => {
    setup({ ...draft, replies: responses.filter(({ displayName }) => displayName !== 'Alex P') })
    await title('Tables')
    expect(rows('Table 1: Brass: Birmingham')).toEqual(['Jim BYouTeaching1st', 'Sam K1st', 'Priya R1st'])
    expect(screen.getByText('Someone in this plan is no longer coming, so they have no seat.')).toBeTruthy()
  })

  it('drops anyone the server says has gone, and keeps the rest of the moves', async () => {
    const { api, now } = setup(draft)
    await title('Tables')
    api.savePlan.mockRejectedValueOnce(new ApiError(409, 'plan-outdated'))
    now.replies = responses.filter(({ displayName }) => displayName !== 'Alex P')
    move('Fran O', 'Cascadia')
    expect(await screen.findByText('Someone in this plan is no longer coming, so they have no seat.')).toBeTruthy()
    await waitFor(() =>
      expect(savedTables(api).at(-1)).toEqual([
        seat(BRASS, 'Jim B', 'Sam K', 'Priya R'),
        seat(CASCADIA, 'Chris T', 'Dan W', 'Ellie M', 'Fran O'),
      ]),
    )
  })

  it('goes back to the lists when someone else has unlocked the night', async () => {
    const { api, now } = setup(draft)
    await title('Tables')
    api.savePlan.mockRejectedValueOnce(new ApiError(409, 'night-closed'))
    now.night = night()
    now.plan = null
    move('Fran O', 'Cascadia')
    expect(await screen.findByText("This night has changed, so your last change wasn't saved.")).toBeTruthy()
    expect(button('Lock and plan')).toBeTruthy()
  })
})

describe('publishing', () => {
  it('publishes the whole plan, then says members can see it', async () => {
    const { api } = setup(draft)
    await title('Tables')
    press('Publish to the group')
    expect(await screen.findByText('Published')).toBeTruthy()
    expect(screen.getByText('Members can see this plan')).toBeTruthy()
    expect(api.savePlan.mock.calls.map(([, , body]) => [body.tables, body.publish])).toEqual([[drafted, true]])
    expect(screen.queryByRole('button', { name: /Publish/ })).toBeNull()
    // Where Publish was, the way to tell the group.
    expect(button('Share as text')).toBeTruthy()
  })

  it('keeps an edit to a published plan as a draft until Publish changes', async () => {
    const { api } = setup(live)
    await screen.findByText('Published')
    move('Fran O', 'Cascadia')
    expect(screen.queryByText('Published')).toBeNull()
    expect(screen.getByText('Members still see the last plan you published.')).toBeTruthy()
    await waitFor(() => expect(api.savePlan.mock.calls.map(([, , { publish }]) => publish)).toEqual([false]))
    press('Publish changes')
    expect(await screen.findByText('Published')).toBeTruthy()
    // Moving someone and back is no change at all.
    move('Fran O', 'Not seated')
    move('Fran O', 'Cascadia')
    expect(screen.getByText('Published')).toBeTruthy()
  })

  it('says when it could not publish, and still offers to', async () => {
    const { api } = setup(draft)
    await title('Tables')
    api.savePlan.mockRejectedValueOnce(new Error('offline'))
    press('Publish to the group')
    expect(await screen.findByText("Couldn't publish. Try again.")).toBeTruthy()
    expect(screen.queryByText('Published')).toBeNull()
    expect(button('Publish to the group').disabled).toBe(false)
  })
})

describe('sharing the plan as text (FR-TP-6)', () => {
  it('is offered once the plan is published, opens Share plan, and Back returns to the tables', async () => {
    const { api } = setup(live)
    await screen.findByText('Published')
    press('Share as text')
    expect(await title('Share plan')).toBeTruthy()
    expect(api.getPlan).toHaveBeenCalledTimes(1)
    press('Back')
    expect(await title('Tables')).toBeTruthy()
    expect(screen.getByText('Published')).toBeTruthy()
  })

  it('is not offered for a draft, nor before there is a plan, since members have nothing to be told', async () => {
    setup(draft)
    await title('Tables')
    expect(screen.queryByRole('button', { name: /^Share/ })).toBeNull()
  })

  it('still shares what members see while there are changes not yet published', async () => {
    setup(live)
    await screen.findByText('Published')
    move('Fran O', 'Cascadia')
    expect(screen.getByRole('button', { name: 'Publish changes' })).toBeTruthy()
    press('Share the plan members see')
    expect(await title('Share plan')).toBeTruthy()
  })
})

describe('unlocking', () => {
  it.each([
    ['draft', draft, 'This plan is discarded, and players can change their responses again.'],
    ['published plan', live, 'Members stop seeing these tables, and can change their responses again.'],
  ])('asks before losing a %s, then goes back to the lists', async (_, state, text) => {
    const { api } = setup(state)
    await title('Tables')
    press('Unlock')
    expect(api.lockNight).not.toHaveBeenCalled()
    expect(dialog().getByText(text)).toBeTruthy()
    fireEvent.click(dialog().getByRole('button', { name: 'Unlock responses' }))
    await title('Plan tables')
    expect(button('Lock and plan')).toBeTruthy()
    expect(api.lockNight.mock.calls).toEqual([[credentials, NIGHT, false]])
  })

  it('needs no question when there is no plan yet', async () => {
    const { api } = setup({ shown: locked() })
    await title('Plan tables')
    press('Unlock')
    await waitFor(() => expect(button('Lock and plan')).toBeTruthy())
    expect(api.lockNight).toHaveBeenCalledOnce()
  })
})

it('offers every game on the night when moving a player', async () => {
  setup(draft)
  await title('Tables')
  press(/^Move Dan W/)
  expect(dialog().getAllByRole('button').map(({ textContent }) => textContent)).toEqual([
    "Brass: BirminghamDan's 1st choice · table goes to 5 (max 4)",
    "Ark NovaDan's 3rd choice · not running, needs a teacher",
    'Not seatedLeaves Cascadia with 2 players',
    'Cancel',
  ])
})
