import { parseInviteFragment, parseNightPath, type InviteBody, type InvitePreview } from '@gameseater/core'
import { useEffect, useMemo, useState } from 'react'
import { api as defaultApi, watchDailyLimit, type Api } from './api.ts'
import Groups, { type GroupsApi } from './groups/Groups.tsx'
import { rememberCode } from './groups/inviteCodes.ts'
import { Join, LinkNotAvailable } from './groups/Join.tsx'
import Me from './me/Me.tsx'
import Nights, { type NightsApi } from './nights/Nights.tsx'
import Welcome from './onboarding/Welcome.tsx'
import { clearPlayer, loadPlayer, savePlayer, type StoredPlayer } from './player.ts'
import Resting from './states/Resting.tsx'
import TabBar, { type Tab } from './TabBar.tsx'
import { turnstile as defaultTurnstile, type TurnstileSetup } from './turnstile.ts'

type Props = {
  api?: Pick<Api, 'registerPlayer' | 'renamePlayer' | 'deletePlayer' | 'previewInvite' | 'joinGroup'> &
    GroupsApi &
    NightsApi
  turnstile?: TurnstileSetup
}

/** A registered player on this device, or null: onboarding runs until there is one. */
function registeredPlayer(): StoredPlayer | null {
  const stored = loadPlayer()
  return stored?.registered ? stored : null
}

/**
 * The invite link the app was opened with (`/join#g=...&c=...`, docs/screens.md "Deep links"):
 * its group and code, `invalid` for a `/join` link that does not hold both, or null for any other page.
 */
function openedInvite(): InviteBody | 'invalid' | null {
  if (window.location.pathname !== '/join') return null
  return parseInviteFragment(window.location.hash) ?? 'invalid'
}

const TITLES: Record<Tab, string> = { nights: 'Nights', groups: 'Groups', me: 'Me' }

export default function App({ api: givenApi = defaultApi, turnstile = defaultTurnstile }: Props) {
  const [player, setPlayer] = useState(registeredPlayer)
  const [tab, setTab] = useState<Tab>('nights')
  // D1's free daily limit is used up: every screen shows that until the player tries again.
  const [resting, setResting] = useState(false)
  const api = useMemo(() => watchDailyLimit(givenApi, () => setResting(true)), [givenApi])
  const [invite, setInvite] = useState(openedInvite)
  // What the invite's code opens: null while the server checks it.
  const [preview, setPreview] = useState<InvitePreview | 'unavailable' | null>(null)
  // Whether this player is already in the invite's group: null until known.
  const [alreadyMember, setAlreadyMember] = useState<boolean | null>(null)
  const [openGroupId, setOpenGroupId] = useState<string | undefined>()
  // The night the app's share link names (`/n/<id>`): `invalid` for a link without a real ID.
  const [openNightId, setOpenNightId] = useState(() => parseNightPath(window.location.pathname) ?? undefined)
  const rest = <Resting title={player ? TITLES[tab] : 'gameSeater'} onRetry={() => setResting(false)} />

  useEffect(() => {
    // The night's ID is never shown (FR-GN-3), so it leaves the address bar once the app has read it.
    if (parseNightPath(window.location.pathname) !== null) window.history.replaceState(null, '', '/')
  }, [])

  useEffect(() => {
    if (invite === null) return
    // The code leaves the address bar, and so the history, as soon as the app has read it.
    window.history.replaceState(null, '', '/')
    if (invite !== 'invalid') api.previewInvite(invite).then(setPreview, () => setPreview('unavailable'))
  }, [invite, api])

  function finishInvite(groupId?: string) {
    setInvite(null)
    setPreview(null)
    setAlreadyMember(null)
    if (groupId) {
      setTab('groups')
      setOpenGroupId(groupId)
    }
  }

  const playerId = player?.id
  const playerSecret = player?.secret
  useEffect(() => {
    if (!playerId || !playerSecret || typeof invite !== 'object' || invite === null) return
    if (preview === null || preview === 'unavailable') return
    const credentials = { id: playerId, secret: playerSecret }
    api.listGroups(credentials).then(
      async groups => {
        if (!groups.some(group => group.id === invite.groupId)) return setAlreadyMember(false)
        // An existing member lands on the group, unchanged (docs/screens.md, "Deep links"), and the
        // device keeps the link's code to share.
        const group = await api.getGroup(credentials, invite.groupId)
        rememberCode(group.id, invite.code, group.codeIssuedAt)
        finishInvite(group.id)
      },
      () => setAlreadyMember(false),
    )
  }, [playerId, playerSecret, invite, preview, api])

  if (resting && (!player || invite !== null)) return <main className="h-app">{rest}</main>

  if (invite !== null) {
    if (invite === 'invalid' || preview === 'unavailable') return <LinkNotAvailable onOk={() => finishInvite()} />
    if (preview !== null) {
      if (!player) {
        return (
          <Welcome
            api={api}
            turnstile={turnstile}
            group={{ name: preview.name, memberNames: preview.memberNames }}
            onRegistered={setPlayer}
          />
        )
      }
      if (alreadyMember === false) {
        return (
          <Join
            name={preview.name}
            memberCount={preview.memberNames.length}
            onNotNow={() => finishInvite()}
            onJoin={async () => {
              const joined = await api.joinGroup({ id: player.id, secret: player.secret }, invite)
              rememberCode(joined.id, invite.code, joined.codeIssuedAt)
              finishInvite(joined.id)
            }}
          />
        )
      }
    }
    return <main className="h-app bg-bg" aria-busy="true" />
  }

  if (!player) {
    return (
      <Welcome
        api={api}
        turnstile={turnstile}
        onRegistered={registered => {
          setPlayer(registered)
          setTab('nights')
        }}
      />
    )
  }

  return (
    // A screen that takes the whole phone, such as My response, marks itself and goes without the tab bar.
    <div className="flex h-app flex-col has-data-full-screen:[&>nav]:hidden">
      <main className="min-h-0 flex-1">
        {resting ? (
          rest
        ) : tab === 'me' ? (
          <Me
            player={player}
            api={api}
            onRenamed={displayName => {
              const renamed = { ...player, displayName }
              savePlayer(renamed)
              setPlayer(renamed)
            }}
            onDeleted={() => {
              clearPlayer()
              setPlayer(null)
            }}
          />
        ) : tab === 'groups' ? (
          <Groups key={openGroupId} player={player} api={api} turnstile={turnstile} openGroupId={openGroupId} />
        ) : (
          <Nights key={openNightId} player={player} api={api} openNightId={openNightId} />
        )}
      </main>
      <TabBar
        current={tab}
        onSelect={selected => {
          setResting(false)
          setOpenNightId(undefined)
          setOpenGroupId(undefined)
          setTab(selected)
        }}
      />
    </div>
  )
}
