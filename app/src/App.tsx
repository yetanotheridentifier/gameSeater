import { useState } from 'react'
import { api as defaultApi, type Api } from './api.ts'
import Me from './me/Me.tsx'
import Welcome from './onboarding/Welcome.tsx'
import { clearPlayer, loadPlayer, savePlayer, type StoredPlayer } from './player.ts'
import TabBar, { type Tab } from './TabBar.tsx'

type Props = { api?: Pick<Api, 'registerPlayer' | 'renamePlayer' | 'deletePlayer'> }

/** A registered player on this device, or null: onboarding runs until there is one. */
function registeredPlayer(): StoredPlayer | null {
  const stored = loadPlayer()
  return stored?.registered ? stored : null
}

const TITLES: Record<Exclude<Tab, 'me'>, string> = { nights: 'Nights', groups: 'Groups' }

export default function App({ api = defaultApi }: Props) {
  const [player, setPlayer] = useState(registeredPlayer)
  const [tab, setTab] = useState<Tab>('nights')

  if (!player) {
    return (
      <Welcome
        api={api}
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
        {tab === 'me' ? (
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
      <TabBar current={tab} onSelect={setTab} />
    </div>
  )
}
