import type { GroupSummary } from '@gameseater/core'
import { useCallback, useEffect, useState } from 'react'
import type { Api } from '../api.ts'
import { ChevronRight } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import type { TurnstileSetup } from '../turnstile.ts'
import { listRow, primaryButton, toast } from '../ui.ts'
import CreateGroup from './CreateGroup.tsx'
import GroupDetail from './GroupDetail.tsx'
import { rememberCode } from './inviteCodes.ts'

export type GroupsApi = Pick<
  Api,
  'listGroups' | 'getGroup' | 'createGroup' | 'rotateInvite' | 'removeMember' | 'makeAdmin' | 'leaveGroup'
>

type Props = {
  player: StoredPlayer
  api: GroupsApi
  turnstile?: TurnstileSetup
  /** A group to open straight away, such as the one an invite link just joined. */
  openGroupId?: string | undefined
}

const memberCount = (count: number) => `${count} ${count === 1 ? 'member' : 'members'}`

/** S12, My groups, and the screens it opens: S13 Group and S14 Create group. */
export default function Groups({ player, api, turnstile, openGroupId }: Props) {
  const [groups, setGroups] = useState<GroupSummary[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<string | undefined>(openGroupId)
  const [creating, setCreating] = useState(false)
  const credentials = { id: player.id, secret: player.secret }

  const load = useCallback(() => {
    api.listGroups({ id: player.id, secret: player.secret }).then(
      loaded => {
        setGroups(loaded)
        setFailed(false)
      },
      () => setFailed(true),
    )
  }, [api, player.id, player.secret])

  useEffect(load, [load])

  if (open) {
    return (
      <GroupDetail
        player={player}
        groupId={open}
        api={api}
        onBack={() => {
          setOpen(undefined)
          load()
        }}
        onLeft={() => {
          setOpen(undefined)
          load()
        }}
      />
    )
  }

  return (
    <div className="flex h-full flex-col">
      <header className="px-4 pt-[calc(env(safe-area-inset-top)+--spacing(3))]">
        <h1 className="pt-2 pb-4 text-large-title">Groups</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4">
        {failed && (
          <div role="status" className={toast}>
            Couldn&apos;t load your groups. Check your connection.
          </div>
        )}
        {groups && groups.length > 0 && (
          <ul className="overflow-hidden rounded-md bg-surface">
            {groups.map(group => (
              <li key={group.id} className="border-b border-separator last:border-b-0">
                <button type="button" className={`${listRow} text-ink`} onClick={() => setOpen(group.id)}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-body">{group.name}</span>
                    <span className="block text-footnote text-ink-muted">
                      {memberCount(group.memberCount)}
                      {group.role === 'admin' ? ' · Admin' : ''}
                    </span>
                  </span>
                  <ChevronRight className="text-control-border" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {groups && groups.length === 0 && (
          <p className="px-4 text-center text-callout text-ink-muted">
            You&apos;re not in a group yet. Open an invite link from your group, or create one.
          </p>
        )}
      </div>
      <div className="border-t border-separator bg-surface px-4 py-2">
        <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
          Create group
        </button>
      </div>
      {creating && (
        <CreateGroup
          turnstile={turnstile}
          onCancel={() => setCreating(false)}
          onCreate={async (group, token) => {
            const created = await api.createGroup(credentials, group, token)
            rememberCode(created.group.id, created.joinCode, created.group.codeIssuedAt)
            setCreating(false)
            setOpen(created.group.id)
          }}
        />
      )}
    </div>
  )
}
