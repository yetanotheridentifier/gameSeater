import { useMemo, useState } from 'react'
import { api as defaultApi, watchDailyLimit, type Api } from './api.ts'
import Me from './me/Me.tsx'
import Welcome from './onboarding/Welcome.tsx'
import { clearPlayer, loadPlayer, savePlayer, type StoredPlayer } from './player.ts'
import Resting from './states/Resting.tsx'
import TabBar, { type Tab } from './TabBar.tsx'
import { turnstile as defaultTurnstile, type TurnstileSetup } from './turnstile.ts'

type Props = {
  api?: Pick<Api, 'registerPlayer' | 'renamePlayer' | 'deletePlayer'>
  turnstile?: TurnstileSetup
}

/** A registered player on this device, or null: onboarding runs until there is one. */
function registeredPlayer(): StoredPlayer | null {
  const stored = loadPlayer()
  return stored?.registered ? stored : null
}

const TITLES: Record<Tab, string> = { nights: 'Nights', groups: 'Groups', me: 'Me' }

export default function App({ api: givenApi = defaultApi, turnstile = defaultTurnstile }: Props) {
  const [player, setPlayer] = useState(registeredPlayer)
  const [tab, setTab] = useState<Tab>('nights')
  // D1's free daily limit is used up: every screen shows that until the player tries again.
  const [resting, setResting] = useState(false)
  const api = useMemo(() => watchDailyLimit(givenApi, () => setResting(true)), [givenApi])
  const rest = <Resting title={player ? TITLES[tab] : 'gameSeater'} onRetry={() => setResting(false)} />

  if (!player) {
    if (resting) return <main className="h-dvh">{rest}</main>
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
    <div className="flex h-dvh flex-col">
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
        ) : (
          <header className="px-4 pt-[calc(env(safe-area-inset-top)+--spacing(3))]">
            <h1 className="pt-2 pb-4 text-large-title">{TITLES[tab]}</h1>
          </header>
        )}
      </main>
      <TabBar
        current={tab}
        onSelect={selected => {
          setResting(false)
          setTab(selected)
        }}
      />
    </div>
  )
}
