import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StoredPlayer } from '../player.ts'
import Me from './Me.tsx'

afterEach(cleanup)

const jim: StoredPlayer = {
  id: '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
  secret: '0123456789abcdef0123456789abcdef',
  displayName: 'Jim B',
  registered: true,
}

function setup() {
  const api = {
    renamePlayer: vi.fn(async (credentials: { id: string }, displayName: string) => ({ id: credentials.id, displayName })),
    deletePlayer: vi.fn(async () => undefined),
  }
  const onRenamed = vi.fn()
  const onDeleted = vi.fn()
  render(<Me player={jim} api={api} onRenamed={onRenamed} onDeleted={onDeleted} />)
  return { api, onRenamed, onDeleted }
}

const credentials = { id: jim.id, secret: jim.secret }

describe('Me (S15)', () => {
  it('shows the name and the delete action', () => {
    setup()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Me')
    expect(screen.getByRole('button', { name: /Name/ }).textContent).toContain('Jim B')
    expect(screen.getByRole('button', { name: 'Delete me' })).toBeTruthy()
  })

  describe('rename', () => {
    const open = () => {
      fireEvent.click(screen.getByRole('button', { name: /Name/ }))
      return screen.getByRole('dialog', { name: 'Change your name' })
    }
    const field = (sheet: HTMLElement) => within(sheet).getByLabelText('Your name in the group') as HTMLInputElement
    const save = (sheet: HTMLElement) => within(sheet).getByRole('button', { name: 'Save' }) as HTMLButtonElement

    it('opens a sheet with the current name, and saves only a changed, valid name', () => {
      setup()
      const sheet = open()
      expect(within(sheet).getByRole('heading', { name: 'Name' })).toBeTruthy()
      expect(field(sheet).value).toBe('Jim B')
      expect(save(sheet).disabled).toBe(true)
      fireEvent.change(field(sheet), { target: { value: 'J' } })
      expect(save(sheet).disabled).toBe(true)
      fireEvent.change(field(sheet), { target: { value: 'Jim Bee' } })
      expect(save(sheet).disabled).toBe(false)
    })

    it('saves the new name and closes', async () => {
      const { api, onRenamed } = setup()
      const sheet = open()
      fireEvent.change(field(sheet), { target: { value: ' Jim  Bee ' } })
      fireEvent.click(save(sheet))
      await waitFor(() => expect(onRenamed).toHaveBeenCalledWith('Jim Bee'))
      expect(api.renamePlayer).toHaveBeenCalledWith(credentials, 'Jim Bee')
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('closes on Cancel without saving', () => {
      const { api } = setup()
      const sheet = open()
      fireEvent.change(field(sheet), { target: { value: 'Jim Bee' } })
      fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(api.renamePlayer).not.toHaveBeenCalled()
    })

    it('stays open with the new name when saving fails', async () => {
      const { api, onRenamed } = setup()
      api.renamePlayer.mockRejectedValueOnce(new Error('offline'))
      const sheet = open()
      fireEvent.change(field(sheet), { target: { value: 'Jim Bee' } })
      fireEvent.click(save(sheet))
      expect((await within(sheet).findByRole('status')).textContent).toBe("Couldn't save. Your changes are still here.")
      expect(field(sheet).value).toBe('Jim Bee')
      expect(onRenamed).not.toHaveBeenCalled()
    })
  })

  describe('delete me', () => {
    const open = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete me' }))
      return screen.getByRole('alertdialog', { name: 'Delete me?' })
    }

    it('asks first, with the design wording', () => {
      setup()
      const dialog = open()
      expect(dialog.textContent).toContain("Removes you from every group and night. This can't be undone.")
    })

    it('does nothing on Cancel', () => {
      const { api } = setup()
      fireEvent.click(within(open()).getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(api.deletePlayer).not.toHaveBeenCalled()
    })

    it('deletes the player when confirmed', async () => {
      const { api, onDeleted } = setup()
      fireEvent.click(within(open()).getByRole('button', { name: 'Delete me' }))
      await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce())
      expect(api.deletePlayer).toHaveBeenCalledWith(credentials)
    })

    it('says so when deleting fails, and keeps the player', async () => {
      const { api, onDeleted } = setup()
      api.deletePlayer.mockRejectedValueOnce(new Error('offline'))
      const dialog = open()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete me' }))
      expect((await within(dialog).findByRole('status')).textContent).toBe("Couldn't delete. Try again.")
      expect(onDeleted).not.toHaveBeenCalled()
    })
  })
})
