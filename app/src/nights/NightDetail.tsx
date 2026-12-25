import {
  nightIdSchema,
  nightLink,
  type CreateNightBody,
  type DateOptionView,
  type NightDetail as Night,
  type PublishedTable,
  type Reply,
  zoneNote,
} from '@gameseater/core'
import { useEffect, useState } from 'react'
import { ApiError } from '../api.ts'
import { ActionSheet } from '../dialogs.tsx'
import { Ban, ChevronRight, Link, Lock, Pencil, Pin, Share, TableTop, Trash, Users } from '../icons.tsx'
import type { StoredPlayer } from '../player.ts'
import ScreenHeader, { headerButton } from '../ScreenHeader.tsx'
import { shareLink } from '../shareLink.ts'
import StateMessage from '../states/StateMessage.tsx'
import { plural } from '../tables/planText.ts'
import PlanTables from '../tables/PlanTables.tsx'
import Tables from '../tables/Tables.tsx'
import { footerAction, listRow, primaryButton, sheetAction, toast } from '../ui.ts'
import { useConfirm } from '../useConfirm.ts'
import { AttendanceControl } from './Attendance.tsx'
import Attendees from './Attendees.tsx'
import Games from './Games.tsx'
import MyResponse from './MyResponse.tsx'
import NightForm from './NightForm.tsx'
import { DateOptionList, PickDate, YourDates } from './DatePoll.tsx'
import { comingCounts, findingDate, mayRank, nightWhen, timeIn } from './nightText.ts'
import type { NightsApi } from './Nights.tsx'

type Props = {
  player: StoredPlayer
  /** From the list, or from a share link, so not known to be a real night, or even an ID. */
  nightId: string
  api: Omit<NightsApi, 'listGroups' | 'listNights' | 'createNight'>
  onBack: () => void
}

/**
 * S6, Night: when and where, the share link (FR-GN-6), a one-tap reply (FR-RP-1), who is coming, Edit
 * night and Plan tables (S10) for whoever manages it (FR-GN-4, FR-TP-1), the games suggested (FR-GS-1), and
 * My response (S9), or the tables once they are published (FR-TP-7), with the player's own table or that
 * they have no seat. A night the server does not give this player shows that the link does not work (S16).
 */
export default function NightDetail({ player, nightId, api, onBack }: Props) {
  const { id, secret } = player
  const isId = nightIdSchema.safeParse(nightId).success
  const [night, setNight] = useState<Night | null>(null)
  const [failure, setFailure] = useState<'unavailable' | 'connection' | null>(isId ? null : 'unavailable')
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)
  /** The screen open over the night: who's coming, its tables, or My response, perhaps to rank one game. */
  const [over, setOver] = useState<'attendees' | 'plan' | 'tables' | 'dates' | { rank?: string } | null>(null)
  /** The date the organiser is picking (S19). */
  const [picking, setPicking] = useState<DateOptionView | null>(null)
  /** A reply on its way to the server. */
  const [replying, setReplying] = useState<Reply | null>(null)
  const [replyFailed, setReplyFailed] = useState(false)

  useEffect(() => {
    if (!isId) return
    api
      .getNight({ id, secret }, nightId)
      .then(setNight, error =>
        setFailure(error instanceof ApiError && error.status === 404 ? 'unavailable' : 'connection'),
      )
  }, [api, id, secret, nightId, isId])

  if (failure === 'unavailable') return <LinkNotWorking onLeave={onBack} />
  if (!night) {
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader title="" onBack={onBack} />
        {failure && (
          <div role="status" className={`${toast} m-4`}>
            Couldn&apos;t load this night. Check your connection.
          </div>
        )}
      </div>
    )
  }

  const when = nightWhen(night)
  const { date } = when
  const time = timeIn(when)
  const deleteNight = async () => {
    await api.deleteNight({ id, secret }, night.id)
    onBack()
  }
  if (night.status === 'cancelled') {
    return <CancelledNight night={night} date={date} time={time} onBack={onBack} onDeleteNight={deleteNight} />
  }
  if (over === 'attendees') return <Attendees night={night} onBack={() => setOver(null)} />
  if (over === 'dates') {
    return (
      <YourDates
        night={night}
        player={player}
        api={api}
        onClose={now => {
          if (now) setNight(now)
          setOver(null)
        }}
      />
    )
  }
  if (over === 'tables') return <Tables player={player} night={night} api={api} onBack={() => setOver(null)} />
  if (over === 'plan') {
    return (
      <PlanTables
        player={player}
        nightId={night.id}
        api={api}
        onClose={now => {
          if (now) setNight(now)
          setOver(null)
          // Publishing changes what the night shows, and planning may have learnt nothing of the rest.
          api.getNight({ id, secret }, night.id).then(setNight, () => {})
        }}
      />
    )
  }
  if (over) {
    return (
      <MyResponse
        player={player}
        nightId={night.id}
        api={api}
        foundId={over.rank}
        onClose={now => {
          if (now) setNight(now)
          setOver(null)
        }}
      />
    )
  }

  /**
   * Saves Edit night: a dated night's date and place, or a night finding a date's list of dates and its
   * place (FR-DP-5) and I can host (FR-DP-10), which are a call each. The dates go first and are kept if a
   * later call fails.
   */
  async function saveEdit(edit: CreateNightBody): Promise<Night> {
    const credentials = { id, secret }
    if (!('dateOptions' in edit)) {
      // The zone is sent only when it changed, so an edit of anything else reads as it always did.
      const moved = night!.timeZone !== undefined && edit.timeZone !== night!.timeZone
      return api.editNight(credentials, night!.id, {
        startsAt: edit.startsAt,
        ...(moved ? { timeZone: edit.timeZone } : {}),
        location: edit.location,
      })
    }
    let now = night!
    // The zone goes first: the dates kept are then at the starts the form shows, in the new zone.
    if (night!.timeZone !== undefined && edit.timeZone !== night!.timeZone) {
      now = await api.editNight(credentials, now.id, { timeZone: edit.timeZone })
      setNight(now)
    }
    const ids = edit.dateOptions.map(option => option.id).join()
    if (ids !== now.dateOptions.map(option => option.id).join()) {
      now = await api.replaceDateOptions(credentials, now.id, edit.dateOptions)
      setNight(now)
    }
    if (edit.location !== undefined && edit.location !== now.location) {
      now = await api.editNight(credentials, now.id, { location: edit.location })
      setNight(now)
    }
    if (edit.hosting !== undefined && edit.hosting !== (now.hosting === true)) {
      now = await api.editNight(credentials, now.id, { hosting: edit.hosting })
    }
    return now
  }

  /** Saves a reply at one tap, with the ranking as it was: a response is always saved whole. */
  async function reply(attendance: Reply, current: Night) {
    if (replying || attendance === current.myAttendance) return
    setReplying(attendance)
    setReplyFailed(false)
    try {
      const { ranking } = await api.getMyResponse({ id, secret }, current.id)
      setNight(await api.saveMyResponse({ id, secret }, current.id, { attendance, ranking }))
    } catch (error) {
      // A refusal means the night moved on, so shows it as it is now.
      const now =
        error instanceof ApiError && error.status === 409
          ? await api.getNight({ id, secret }, current.id).catch(() => null)
          : null
      if (now) setNight(now)
      setReplyFailed(now?.canRespond !== false)
    }
    setReplying(null)
  }

  const coming = comingCounts(night)
  const locked = night.status === 'locked'
  const finding = findingDate(night)
  // Your dates is how anyone, the organiser included, starts answering a poll. canRespond is false until
  // there is a Yes or Maybe, so it cannot gate it: only a date still to come can.
  const datesToAnswer = finding && night.dateOptions.some(({ startsAt }) => startsAt > new Date().toISOString())
  const replies = night.attendees.length + night.declined
  const { yourTable } = night
  /** Coming, or perhaps, but at no table members can see. Only this player's own reply and seat say so. */
  const noSeat =
    night.tablesPublished && !yourTable && (night.myAttendance === 'yes' || night.myAttendance === 'maybe')

  return (
    <div className="flex h-full flex-col">
      <ScreenHeader
        title={night.groupName}
        onBack={onBack}
        action={
          <button
            type="button"
            aria-label="Share night"
            className={headerButton}
            onClick={async () => setCopied(await shareLink(night.groupName, nightLink(window.location.origin, night.id)))}
          >
            <Share />
          </button>
        }
      />
      {/* The games take what height is left and scroll; on a phone too short for that, the whole night does. */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-4">
        {locked && (
          <p role="status" className="flex items-center gap-2 text-callout">
            <span className="flex-none text-ink-muted">
              <Lock />
            </span>
            Responses are locked.
          </p>
        )}
        <div>
          <h2 className="text-title">{finding ? 'Find a date' : `${date} · ${time}`}</h2>
          {night.location && (
            <p className="flex items-center gap-1 text-callout text-ink-muted">
              <span className="flex-none">
                <Pin size={16} />
              </span>
              <span className="min-w-0 wrap-anywhere">{night.location}</span>
            </p>
          )}
        </div>
        {yourTable && (
          <button
            type="button"
            className="flex shrink-0 items-center gap-3 rounded-md bg-highlight px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            onClick={() => setOver('tables')}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-footnote text-ink-muted">Your table</span>
              <span className="block text-headline wrap-anywhere">{yourTable.gameName}</span>
              <span className="block text-callout wrap-anywhere">{yourTableText(yourTable)}</span>
            </span>
            <ChevronRight className="flex-none text-ink-muted" />
          </button>
        )}
        {noSeat && <p className="shrink-0 rounded-md bg-surface px-4 py-3 text-body">You don&apos;t have a seat yet</p>}
        {copied && (
          <div role="status" className={toast}>
            Copied. Paste it into your group chat.
          </div>
        )}
        {finding && zoneNote(night.timeZone) && (
          <p className="text-footnote text-ink-muted">{`Times are in ${zoneNote(night.timeZone)}.`}</p>
        )}
        {finding && (
          <DateOptionList night={night} {...(night.canEdit ? { onPick: setPicking } : {})} />
        )}
        {night.canRespond && !finding && (
          <AttendanceControl value={replying ?? night.myAttendance} onSelect={attendance => reply(attendance, night)} />
        )}
        {replyFailed && (
          <div role="status" className={`${toast} shrink-0`}>
            Couldn&apos;t save. Try again.
          </div>
        )}
        {!finding && (
        <button
          type="button"
          className="flex min-h-touch-min w-full shrink-0 items-center gap-3 rounded-md bg-surface px-4 text-left text-callout focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          onClick={() => setOver('attendees')}
        >
          <span className="flex-none text-ink-muted">
            <Users size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <b className="font-semibold">{`${coming.yes} coming`}</b>
            {coming.maybe > 0 && ` · ${coming.maybe} maybe`}
          </span>
          <ChevronRight className="flex-none text-control-border" />
        </button>
        )}
        {(night.canEdit || night.canPlan || (finding && night.canRespond && mayRank(night))) && (
          <div className="shrink-0 divide-y divide-separator overflow-hidden rounded-md bg-surface">
            {night.canPlan && (
              <button type="button" className={`${listRow} text-accent`} onClick={() => setOver('plan')}>
                <TableTop />
                <span className="min-w-0 flex-1">
                  <span className="block text-body">Plan tables</span>
                  <span className="block text-footnote text-ink-muted">
                    {night.tablesPublished
                      ? 'Published'
                      : `${plural(replies, 'response')} · ${locked ? 'locked' : 'not locked'}`}
                  </span>
                </span>
                <ChevronRight className="text-control-border" />
              </button>
            )}
            {night.canEdit && (
              <button type="button" className={`${listRow} text-accent`} onClick={() => setEditing(true)}>
                <Pencil />
                <span className="min-w-0 flex-1 text-body">Edit night</span>
                <ChevronRight className="text-control-border" />
              </button>
            )}
            {finding && night.canRespond && mayRank(night) && (
              <button type="button" className={`${listRow} text-accent`} onClick={() => setOver({})}>
                <span className="min-w-0 flex-1 text-body">Rank games</span>
                <ChevronRight className="text-control-border" />
              </button>
            )}
          </div>
        )}
        <Games night={night} player={player} api={api} onChanged={setNight} onRankGame={rank => setOver({ rank })} />
      </div>
      {(finding ? datesToAnswer : night.canRespond || locked) && (
        <div className="border-t border-separator bg-surface px-4 py-2">
          <button
            type="button"
            className={primaryButton}
            onClick={() => setOver(finding ? 'dates' : night.tablesPublished ? 'tables' : {})}
          >
            {finding ? 'Your dates' : night.tablesPublished ? 'See all tables' : 'My response'}
          </button>
        </div>
      )}
      {picking && (
        <PickDate
          night={night}
          option={picking}
          player={player}
          api={api}
          onClose={() => setPicking(null)}
          onPicked={now => {
            setNight(now)
            setPicking(null)
          }}
        />
      )}
      {editing && (
        <EditNight
          night={night}
          player={player}
          api={api}
          onClose={() => setEditing(false)}
          onSave={async edit => {
            setNight(await saveEdit(edit))
            setEditing(false)
          }}
          onCancelNight={async () => {
            setNight(await api.cancelNight({ id, secret }, night.id))
            setEditing(false)
          }}
          onDeleteNight={deleteNight}
        />
      )}
    </div>
  )
}

/** "Jim B teaching · 4 players" */
function yourTableText({ players }: PublishedTable): string {
  const teacher = players.find(({ teaching }) => teaching)
  return `${teacher ? `${teacher.displayName} teaching` : 'No teacher'} · ${plural(players.length, 'player')}`
}

/** Edit night (S7), with Cancel night and, for a group admin, Delete night, each asking first. */
function EditNight({
  night,
  player,
  api,
  onClose,
  onSave,
  onCancelNight,
  onDeleteNight,
}: {
  night: Night
  player: StoredPlayer
  api: Pick<NightsApi, 'listLocations'>
  onClose: () => void
  onSave: (edit: CreateNightBody) => Promise<void>
  onCancelNight: () => Promise<void>
  onDeleteNight: () => Promise<void>
}) {
  const [asking, setAsking] = useState<'cancel' | 'delete' | null>(null)
  const { busy, failed, reset, confirm } = useConfirm()

  function ask(what: 'cancel' | 'delete') {
    reset()
    setAsking(what)
  }

  const message = failed ? "Couldn't save. Try again." : null

  return (
    <>
      <NightForm
        title="Edit night"
        action="Save"
        night={night}
        player={player}
        api={api}
        onCancel={onClose}
        onSubmit={(_groupId, edit) => onSave(edit)}
      >
        <button type="button" className={footerAction} onClick={() => ask('cancel')}>
          <Ban />
          Cancel night
        </button>
        {night.canDelete && (
          <button type="button" className={footerAction} onClick={() => ask('delete')}>
            <Trash size={20} />
            Delete night
          </button>
        )}
      </NightForm>
      {asking === 'cancel' && (
        <ActionSheet
          title="Cancel this night?"
          text={`Everyone in ${night.groupName} will see it's cancelled.`}
          message={message}
          cancel="Keep night"
          onCancel={() => setAsking(null)}
        >
          <button type="button" className={sheetAction('warning')} disabled={busy} onClick={() => confirm(onCancelNight)}>
            <Ban />
            Cancel night
          </button>
        </ActionSheet>
      )}
      {asking === 'delete' && (
        <DeleteNight
          groupName={night.groupName}
          failed={failed}
          busy={busy}
          onConfirm={() => confirm(onDeleteNight)}
          onCancel={() => setAsking(null)}
        />
      )}
    </>
  )
}

/** A cancelled night cannot be edited or restored, but a group admin can still delete it. */
function CancelledNight({
  night,
  date,
  time,
  onBack,
  onDeleteNight,
}: {
  night: Night
  date: string
  time: string
  onBack: () => void
  onDeleteNight: () => Promise<void>
}) {
  const [asking, setAsking] = useState(false)
  const { busy, failed, reset, confirm } = useConfirm()
  return (
    <div className="flex h-full flex-col">
      <ScreenHeader title={night.groupName} onBack={onBack} />
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <span className="text-warning">
          <Ban size={48} />
        </span>
        <h2 className="text-title font-bold">This night is cancelled</h2>
        <p className="text-callout text-ink-muted">
          {[night.startsAt === null ? date : `${date} · ${time}`, night.location].filter(Boolean).join(' · ')}
        </p>
      </div>
      {night.canDelete && (
        <div className="px-4 pb-[calc(env(safe-area-inset-bottom)+--spacing(4))]">
          <button
            type="button"
            className={footerAction}
            onClick={() => {
              reset()
              setAsking(true)
            }}
          >
            <Trash size={20} />
            Delete night
          </button>
        </div>
      )}
      {asking && (
        <DeleteNight
          groupName={night.groupName}
          failed={failed}
          busy={busy}
          onConfirm={() => confirm(onDeleteNight)}
          onCancel={() => setAsking(false)}
        />
      )}
    </div>
  )
}

/** The confirmation for Delete night, from Edit night and from a cancelled night, which cannot be edited. */
function DeleteNight({
  groupName,
  failed,
  busy,
  onConfirm,
  onCancel,
}: {
  groupName: string
  failed: boolean
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <ActionSheet
      title="Delete this night?"
      text={`Removes it for everyone in ${groupName}. This can't be undone.`}
      message={failed ? "Couldn't save. Try again." : null}
      cancel="Keep night"
      onCancel={onCancel}
    >
      <button type="button" className={sheetAction('warning')} disabled={busy} onClick={onConfirm}>
        <Trash size={20} />
        Delete night
      </button>
    </ActionSheet>
  )
}

/** S16 for a night link (docs/design/screens/states/NotFound.png): says nothing about the night. */
function LinkNotWorking({ onLeave }: { onLeave: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-separator bg-surface pt-ios-fade">
        <div className="h-header-height" />
      </div>
      <StateMessage
        icon={<Link size={36} />}
        title="This link doesn't work"
        text="It may be old, or you may no longer be in this group. Ask someone in the group for a new invite."
        action="Go to my nights"
        onAction={onLeave}
      />
    </div>
  )
}
