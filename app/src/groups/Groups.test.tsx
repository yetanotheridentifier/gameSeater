import type { GroupDetail } from '@gameseater/core'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import Groups from './Groups.tsx'
import { rememberCode } from './inviteCodes.ts'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

const me = {
  id: '00000000-0000-4000-8000-000000000001',
  secret: '5eed0000000000000000000000000001',
  displayName: 'Jim B',
  registered: true,
}
const sam = { id: '00000000-0000-4000-8000-000000000002', displayName: 'Sam K', role: 'member' as const }
const GROUP_ID = '00000000-0000-4000-8000-000000000101'
const ISSUED = '2026-12-01T00:00:00.000Z'

function detail(role: 'admin' | 'member', overrides: Partial<GroupDetail> = {}): GroupDetail {
  return {
    id: GROUP_ID,
    name: 'Thursday Games',
    role,
    codeIssuedAt: ISSUED,
    members: [{ id: me.id, displayName: 'Jim B', role }, sam],
    ...overrides,
  }
}

function fakeApi(role: 'admin' | 'member' = 'admin') {
  return {
    listGroups: vi.fn(async () => [
      { id: GROUP_ID, name: 'Thursday Games', memberCount: 9, role: 'admin' as const },
      { id: '00000000-0000-4000-8000-000000000102', name: 'Sunday Boardgamers', memberCount: 14, role: 'member' as const },
    ]),
    getGroup: vi.fn(async () => detail(role)),
    createGroup: vi.fn(async () => ({ group: detail('admin'), joinCode: 'abcdefgh234567ab' })),
    rotateInvite: vi.fn(async () => ({ group: detail('admin', { codeIssuedAt: 'later' }), joinCode: 'zzzzzzzz234567ab' })),
    removeMember: vi.fn(async () => detail('admin', { members: [{ id: me.id, displayName: 'Jim B', role: 'admin' }] })),
    makeAdmin: vi.fn(async () => detail('admin', { members: [{ id: me.id, displayName: 'Jim B', role: 'admin' }, { ...sam, role: 'admin' }] })),
    leaveGroup: vi.fn(async () => undefined),
  }
}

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

describe('My groups (S12)', () => {
  it('lists each group with its member count, marking where the player is admin', async () => {
    render(<Groups player={me} api={fakeApi()} turnstile={turnstile} />)
    const thursday = await screen.findByRole('button', { name: /Thursday Games/ })
    expect(thursday.textContent).toContain('9 members · Admin')
    expect(screen.getByRole('button', { name: /Sunday Boardgamers/ }).textContent).toContain('14 members')
    expect(screen.getByRole('button', { name: /Sunday Boardgamers/ }).textContent).not.toContain('Admin')
  })

  it('creates a group with a creation code, then opens it', async () => {
    const api = fakeApi()
    render(<Groups player={me} api={api} turnstile={turnstile} />)
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }))
    const sheet = screen.getByRole('dialog', { name: 'New group' })
    fireEvent.change(within(sheet).getByLabelText('Group name'), { target: { value: 'Friday Gamers' } })
    fireEvent.change(within(sheet).getByLabelText('Creation code'), { target: { value: 'ABCD-EFGH-2345-67AB' } })
    const create = within(sheet).getByRole('button', { name: 'Create' }) as HTMLButtonElement
    await waitFor(() => expect(create.disabled).toBe(false))
    fireEvent.click(create)
    expect(await screen.findByRole('button', { name: 'Back' })).toBeTruthy()
    expect(api.createGroup).toHaveBeenCalledWith(
      { id: me.id, secret: me.secret },
      { id: expect.any(String), name: 'Friday Gamers', creationCode: 'abcdefgh234567ab' },
      'token',
    )
    expect(await screen.findByRole('button', { name: /Share invite link/ })).toBeTruthy()
  })

  it('says when the creation code has been used or is not valid, and keeps the sheet open', async () => {
    const api = fakeApi()
    api.createGroup.mockRejectedValueOnce(new ApiError(403, 'creation-code'))
    render(<Groups player={me} api={api} turnstile={turnstile} />)
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }))
    const sheet = screen.getByRole('dialog', { name: 'New group' })
    fireEvent.change(within(sheet).getByLabelText('Group name'), { target: { value: 'Friday Gamers' } })
    fireEvent.change(within(sheet).getByLabelText('Creation code'), { target: { value: 'wx4p77kdwx4p77kd' } })
    const create = within(sheet).getByRole('button', { name: 'Create' }) as HTMLButtonElement
    await waitFor(() => expect(create.disabled).toBe(false))
    fireEvent.click(create)
    expect(await within(sheet).findByText("This code has been used or isn't valid.")).toBeTruthy()
    expect(within(sheet).getByLabelText('Creation code').getAttribute('aria-invalid')).toBe('true')
  })
})

describe('Group (S13)', () => {
  async function openThursday(api: ReturnType<typeof fakeApi>) {
    render(<Groups player={me} api={api} turnstile={turnstile} openGroupId={GROUP_ID} />)
    await screen.findByRole('heading', { level: 1, name: 'Thursday Games' })
  }

  it('shows members with Admin and You, and offers a member nothing to manage', async () => {
    await openThursday(fakeApi('member'))
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Members · 2')
    expect(screen.getByText('You')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /New invite link/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Sam K/ })).toBeNull()
  })

  it('offers Share only when this device holds the current code', async () => {
    rememberCode(GROUP_ID, 'abcdefgh234567ab', 'an older code')
    await openThursday(fakeApi('member'))
    expect(screen.queryByRole('button', { name: /Share invite link/ })).toBeNull()
    cleanup()
    rememberCode(GROUP_ID, 'abcdefgh234567ab', ISSUED)
    await openThursday(fakeApi('member'))
    expect(screen.getByRole('button', { name: /Share invite link/ })).toBeTruthy()
  })

  it('copies the invite link, with the code after #', async () => {
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } })
    rememberCode(GROUP_ID, 'abcdefgh234567ab', ISSUED)
    await openThursday(fakeApi('member'))
    fireEvent.click(screen.getByRole('button', { name: /Share invite link/ }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/join#g=${GROUP_ID}&c=abcdefgh234567ab`))
    expect(await screen.findByText('Invite link copied')).toBeTruthy()
  })

  it('lets an admin make a new invite link after confirming', async () => {
    const api = fakeApi()
    await openThursday(api)
    fireEvent.click(screen.getByRole('button', { name: /New invite link/ }))
    const dialog = screen.getByRole('alertdialog', { name: 'Make a new invite link?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'New invite link' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(api.rotateInvite).toHaveBeenCalledWith({ id: me.id, secret: me.secret }, GROUP_ID)
    expect(screen.getByRole('button', { name: /Share invite link/ })).toBeTruthy()
  })

  it('lets an admin make a member admin, or remove them', async () => {
    const api = fakeApi()
    await openThursday(api)
    fireEvent.click(screen.getByRole('button', { name: /Sam K/ }))
    let sheet = screen.getByRole('dialog', { name: 'Sam K' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Make admin' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.makeAdmin).toHaveBeenCalledWith({ id: me.id, secret: me.secret }, GROUP_ID, sam.id)

    fireEvent.click(screen.getByRole('button', { name: /Sam K/ }))
    sheet = screen.getByRole('dialog', { name: 'Sam K' })
    expect(within(sheet).queryByRole('button', { name: 'Make admin' })).toBeNull()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Remove from group' }))
    await waitFor(() => expect(screen.queryByText('Sam K')).toBeNull())
    expect(api.removeMember).toHaveBeenCalledWith({ id: me.id, secret: me.secret }, GROUP_ID, sam.id)
  })

  it('leaves after confirming, and says why when the last admin cannot', async () => {
    const api = fakeApi()
    api.leaveGroup.mockRejectedValueOnce(new ApiError(409, 'last-admin'))
    await openThursday(api)
    fireEvent.click(screen.getByRole('button', { name: 'Leave group' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Leave Thursday Games?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave group' }))
    expect(await within(dialog).findByText('Make another member admin before you leave.')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave group' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Groups' })).toBeTruthy()
  })
})
