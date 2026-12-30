import { Download } from 'lucide-react'
import { Suspense, lazy, useState } from 'react'
import { NavLink, Navigate, Outlet, useLocation } from 'react-router'

import { useMe } from '@/features/auth/auth'
import { DebugMix } from '@/features/player/DebugMix'
import { TrackListSkeleton } from '@/features/library/TrackList'
import { NowPlayingPanel } from '@/features/player/NowPlayingPanel'
import { PlayerBar } from '@/features/player/PlayerBar'
import { usePlayerRuntime } from '@/features/player/usePlayerRuntime'
import { OfflineBanner } from '@/features/offline/Offline'
import { TogetherInviteBanner } from '@/features/together/Together'
import { useTogetherRuntime } from '@/features/together/useTogetherRuntime'
import { useOfflineSync } from '@/features/offline/useOfflineSync'
import { useListeningPresence } from '@/audio/presence'
import { useServerEvents } from '@/lib/events'
import { usePlayer } from '@/stores/player'
import { AmbientBackground } from '@/ui/AmbientBackground'
import { Logo, Wordmark } from '@/ui/Logo'
import { Toaster } from '@/ui/Toaster'

import { AccountMenu } from './AccountMenu'
import { InstallHint } from './InstallHint'
import { isNavActive, MAIN_NAV, useActiveDownloads, type NavItem } from './nav'
import { Sidebar } from './Sidebar'
import { t } from '@/lib/i18n'

// Lecteur plein écran (et glisser-déposer de la file) : chargé à sa première ouverture (D-051).
const FullscreenPlayer = lazy(() =>
  import('@/features/player/FullscreenPlayer').then((m) => ({ default: m.FullscreenPlayer })),
)

function LazyFullscreen() {
  const open = usePlayer((s) => s.fullscreen)
  const [wanted, setWanted] = useState(open)
  if (open && !wanted) setWanted(true)
  return wanted ? (
    <Suspense fallback={null}>
      <FullscreenPlayer />
    </Suspense>
  ) : null
}

const MOBILE_NAV: NavItem[] = [
  ...MAIN_NAV,
  { to: '/downloads', label: t('Ajouts', 'Downloads'), icon: Download },
]

export function Shell() {
  const me = useMe()
  const location = useLocation()
  useServerEvents(Boolean(me.data))
  usePlayerRuntime(Boolean(me.data))
  useTogetherRuntime()
  useOfflineSync(Boolean(me.data))
  useListeningPresence(Boolean(me.data) && me.data?.share_listening !== false)
  const activeDownloads = useActiveDownloads()

  if (me.isPending) return <div className="ambient min-h-dvh" aria-busy="true" />
  if (!me.data) return <Navigate to="/login" replace />

  return (
    <div className="min-h-dvh">
      <AmbientBackground />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-xl focus:bg-[var(--color-accent)] focus:px-4 focus:py-2"
      >
        {t('Aller au contenu', 'Skip to content')}
      </a>

      {/* En-tête mobile : marque + compte (le reste est dans le menu). */}
      <header className="flex items-center justify-between px-4 pt-[var(--edge-top)] md:hidden">
        <div className="flex items-center gap-2">
          <Logo className="size-8" />
          <Wordmark className="text-2xl" />
        </div>
        <AccountMenu placement="down" />
      </header>

      <div className="mx-auto grid min-h-dvh max-w-[1680px] grid-cols-1 gap-4 p-3 md:grid-cols-[17rem_minmax(0,1fr)] md:p-4 xl:grid-cols-[17rem_minmax(0,1fr)_auto]">
        <Sidebar />

        {/* Clé = page : chaque navigation rejoue l'entrée (fondu + léger glissement). */}
        <main
          id="main"
          key={location.pathname}
          className="page-in min-w-0 pb-[var(--space-player-mobile)] md:px-4 md:pt-4 md:pb-[var(--space-player-desktop)]"
        >
          <Suspense fallback={<TrackListSkeleton />}>
            <Outlet />
          </Suspense>
        </main>

        <NowPlayingPanel />
      </div>

      <PlayerBar />
      <LazyFullscreen />
      <DebugMix />
      <TogetherInviteBanner />
      <OfflineBanner />
      <InstallHint />

      {/* Navigation mobile : verre dense, le contenu défile dessous sans jamais se lire au travers. */}
      <nav
        aria-label={t('Navigation principale', 'Main navigation')}
        className="tabbar glass-bar fixed inset-x-0 bottom-0 z-30 flex justify-around border-x-0 border-b-0 px-2 pb-[var(--edge-bottom)] md:hidden"
      >
        {MOBILE_NAV.map((item) => {
          const Icon = item.icon
          const active = isNavActive(item, location.pathname)
          return (
            <NavLink
              key={item.to}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              className={`press relative flex h-16 min-w-16 flex-col items-center justify-center gap-1 text-[11px] ${
                active ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-muted)]'
              }`}
            >
              <span
                className={`grid h-8 w-14 place-items-center rounded-full transition-[background-color] duration-300 ${
                  active ? 'bg-[var(--color-accent)]/30' : ''
                }`}
              >
                <Icon className="size-5" />
              </span>
              {item.label}
              {item.to === '/downloads' && activeDownloads > 0 && (
                <span className="absolute top-1.5 right-2 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--color-pink-300)] px-1 font-mono text-[10px] text-[var(--color-night-950)]">
                  {activeDownloads}
                </span>
              )}
            </NavLink>
          )
        })}
      </nav>

      <Toaster />
    </div>
  )
}
