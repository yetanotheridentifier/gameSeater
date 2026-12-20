import { inviteLink, type GroupDetail as Detail } from '@gameseater/core'
import { useEffect, useState } from 'react'
import { ApiError, type Api } from '../api.ts'
import { ChevronLeft, ChevronRight, Crown, LogOut, Rotate, Share, UserX } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import { listRow, sheetAction, toast } from '../ui.ts'
import { ActionSheet, ConfirmDialog } from './dialogs.tsx'
import { currentCode, rememberCode } from './inviteCodes.ts'

type Props = {
  player: StoredPlayer
  groupId: string
  api: Pick<Api, 'getGroup' | 'rotateInvite' | 'removeMember' | 'makeAdmin' | 'leaveGroup'>
  onBack: () => void
  onLeft: () => void
}

type Member = Detail['members'][number]

/** Up to two initials for a member's avatar: "Jim B" gives "JB". */
const initials = (name: string) =>
  name
    .split(' ')
    .map(part => [...part][0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase()

const couldNotSave = () => "Couldn't save. Try again."

/** S13, Group: the members, the invite link, the admin's actions (FR-GR-4) and Leave group (FR-GR-5). */
export default function GroupDetail({ player, groupId, api, onBack, onLeft }: Props) {
  const [group, setGroup] = useState<Detail | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<'rotate' | 'leave' | Member | null>(null)
  const [memberFailed, setMemberFailed] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const credentials = { id: player.id, secret: player.secret }

  useEffect(() => {
    api.getGroup({ id: player.id, secret: player.secret }, groupId).then(setGroup, () => setFailed(true))
  }, [api, player.id, player.secret, groupId])

  const isAdmin = group?.role === 'admin'
  const code = group ? currentCode(group.id, group.codeIssuedAt) : undefined

  async function share() {
    if (!group || !code) return
    const link = inviteLink(window.location.origin, group.id, code)
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: group.name, url: link })
        return
      }
      await navigator.clipboard.writeText(link)
      setNotice('Invite link copied')
    } catch {
      // The player closed the share sheet, or the clipboard was refused: nothing to undo.
    }
  }

  async function memberAction(member: Member, action: 'admin' | 'remove') {
    setMemberFailed(null)
    try {
      const updated =
        action === 'admin'
          ? await api.makeAdmin(credentials, groupId, member.id)
          : await api.removeMember(credentials, groupId, member.id)
      setGroup(updated)
      setOpen(null)
    } catch {
      setMemberFailed(couldNotSave())
    }
  }

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-separator bg-surface pt-[env(safe-area-inset-top)]">
        <div className="grid h-header-height grid-cols-[88px_minmax(0,1fr)_88px] items-center px-1">
          <button
            type="button"
            aria-label="Back"
            onClick={onBack}
            className="flex size-touch-min items-center justify-center text-accent focus-visible:outline-2 focus-visible:outline-focus"
          >
            <ChevronLeft />
          </button>
          <h1 className="truncate text-center text-headline">{group?.name ?? ''}</h1>
        </div>
      </header>
      {failed && (
        <div role="status" className={`${toast} m-4`}>
          Couldn&apos;t load this group. Check your connection.
        </div>
      )}
      {group && (
        <div className="flex min-h-0 flex-1 flex-col gap-6 px-4 pt-6">
          {(code || isAdmin) && (
            <div className="overflow-hidden rounded-md bg-surface">
              {code && (
                <button type="button" className={`${listRow} border-b border-separator text-accent last:border-b-0`} onClick={share}>
                  <Share />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body">Share invite link</span>
                    <span className="block text-footnote text-ink-muted">Anyone with the link can join</span>
                  </span>
                </button>
              )}
              {isAdmin && (
                <button type="button" className={`${listRow} text-ink`} onClick={() => setOpen('rotate')}>
                  <Rotate />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body">New invite link</span>
                    <span className="block text-footnote text-ink-muted">Old links stop working</span>
                  </span>
                  <ChevronRight className="text-control-border" />
                </button>
              )}
            </div>
          )}
          {notice && (
            <div role="status" className={toast}>
              {notice}
            </div>
          )}
          <div className="flex min-h-0 flex-1 flex-col">
            <h2 className="px-4 pb-2 text-footnote tracking-[0.02em] text-ink-muted uppercase">
              Members · {group.members.length}
            </h2>
            <ul className="mb-4 min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-md bg-surface">
              {group.members.map(member => {
                const me = member.id === player.id
                const content = (
                  <>
                    <span
                      aria-hidden="true"
                      className="flex size-9 items-center justify-center rounded-full bg-bg text-callout font-semibold text-ink-muted"
                    >
                      {initials(member.displayName)}
                    </span>
                    <span className="flex-1 text-body">{member.displayName}</span>
                    <span className="flex items-center gap-2">
                      {member.role === 'admin' && (
                        <span className="rounded-full bg-highlight px-2 py-0.5 text-caption font-semibold text-accent">
                          Admin
                        </span>
                      )}
                      {me && <span className="text-footnote text-ink-muted">You</span>}
                    </span>
                  </>
                )
                return (
                  <li key={member.id} className="border-b border-separator last:border-b-0">
                    {isAdmin && !me ? (
                      <button
                        type="button"
                        className={`${listRow} text-ink`}
                        onClick={() => {
                          setMemberFailed(null)
                          setOpen(member)
                        }}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className={`${listRow} text-ink`}>{content}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
          <div className="-mx-4 border-t border-separator bg-surface px-4 py-2">
            <button
              type="button"
              className="flex min-h-touch-min w-full items-center justify-center gap-2 text-body text-warning focus-visible:outline-2 focus-visible:outline-focus"
              onClick={() => setOpen('leave')}
            >
              <LogOut />
              Leave group
            </button>
          </div>
        </div>
      )}
      {group && open === 'rotate' && (
        <ConfirmDialog
          title="Make a new invite link?"
          text="The current link stops working. Members stay in the group."
          action="New invite link"
          failure={couldNotSave}
          onCancel={() => setOpen(null)}
          onConfirm={async () => {
            const rotated = await api.rotateInvite(credentials, groupId)
            rememberCode(groupId, rotated.joinCode, rotated.group.codeIssuedAt)
            setGroup(rotated.group)
            setOpen(null)
          }}
        />
      )}
      {group && open === 'leave' && (
        <ConfirmDialog
          title={`Leave ${group.name}?`}
          text="You'll need a new invite link to come back."
          action="Leave group"
          destructive
          failure={error =>
            error instanceof ApiError && error.code === 'last-admin'
              ? 'Make another member admin before you leave.'
              : couldNotSave()
          }
          onCancel={() => setOpen(null)}
          onConfirm={async () => {
            await api.leaveGroup(credentials, groupId)
            onLeft()
          }}
        />
      )}
      {group && typeof open === 'object' && open !== null && (
        <ActionSheet title={open.displayName} message={memberFailed} onCancel={() => setOpen(null)}>
          {open.role !== 'admin' && (
            <button type="button" className={sheetAction('accent')} onClick={() => memberAction(open, 'admin')}>
              <Crown />
              Make admin
            </button>
          )}
          <button type="button" className={sheetAction('warning')} onClick={() => memberAction(open, 'remove')}>
            <UserX />
            Remove from group
          </button>
        </ActionSheet>
      )}
    </div>
  )
}
