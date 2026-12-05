import { Suspense, lazy, useState } from 'react'
import { Link } from 'react-router'
import { Maximize2 } from 'lucide-react'

import { player } from '@/audio/controller'
import { formatDuration } from '@/lib/format'
import { t } from '@/lib/i18n'
import { mainArtist } from '@/lib/format'
import { TrackActions } from '@/features/library/TrackActions'
import type { Track } from '@/lib/types'
import { currentTrack, usePlayer, type QueueItem } from '@/stores/player'
import { useRadio } from '@/stores/radio'
import { Cover, IconButton } from '@/ui/primitives'
import { useLongPress } from '@/ui/useLongPress'

// Radio (avec le glisser-déposer de dnd-kit) : chargée à la demande, hors du fichier principal.
const RadioSection = lazy(() => import('./RadioSection').then((m) => ({ default: m.RadioSection })))

/**
 * Panneau « En lecture » (PC large) : grande pochette, titre, file à suivre. Remplace l'ancien
 * rail vide ; masqué quand rien ne joue.
 */
export function NowPlayingPanel() {
  const track = usePlayer((s) => currentTrack(s))
  const queue = usePlayer((s) => s.queue)
  const index = usePlayer((s) => s.index)
  const setFullscreen = usePlayer((s) => s.setFullscreen)
  const radioOn = useRadio((s) => s.context !== null)
  const [menu, setMenu] = useState<Track | null>(null)
  if (!track) return null
  const upcoming = queue.slice(index + 1, index + 9)

  return (
    <aside
      aria-label={t('En lecture', 'Now playing')}
      className="glass sticky top-4 hidden h-[calc(100dvh-var(--space-player-desktop)-1.5rem)] w-[21rem] flex-col overflow-hidden rounded-[var(--radius-card)] xl:flex"
    >
      <div className="flex items-center justify-between px-5 pt-4">
        <p className="text-xs font-medium tracking-[0.2em] text-[var(--color-fg-muted)] uppercase">
          {t('En lecture', 'Now playing')}
        </p>
        <IconButton
          label={t('Ouvrir le lecteur', 'Open player')}
          onClick={() => {
            setFullscreen(true)
          }}
        >
          <Maximize2 className="size-4" />
        </IconButton>
      </div>
      <div className="px-5">
        {/* Clé = morceau : la pochette « arrive » à chaque changement. */}
        <Cover
          key={track.id}
          src={track.cover_large_url ?? track.cover_url}
          rounded="rounded-[1.5rem]"
          className="cover-in aspect-square w-full shadow-2xl shadow-black/50"
        />
        <h2 className="display mt-4 truncate text-[1.75rem]">{track.title}</h2>
        <Link
          to={`/library/artist/${encodeURIComponent(mainArtist(track.artist))}`}
          className="block truncate text-sm text-[var(--color-fg-muted)] underline-offset-4 hover:underline"
        >
          {track.artist}
        </Link>
      </div>

      <div className="mt-5 min-h-0 flex-1 overflow-y-auto px-3 pb-3 [scrollbar-width:thin]">
        <p className="px-2 pb-2 text-sm font-medium">{t('À suivre', 'Up next')}</p>
        {upcoming.length === 0 ? (
          !radioOn && (
            <p className="px-2 text-sm text-[var(--color-fg-muted)]">
              {t('Rien après ce morceau.', 'Nothing after this track.')}
            </p>
          )
        ) : (
          <ul className="space-y-0.5">
            {upcoming.map((item, i) => (
              <UpcomingRow
                key={item.uid}
                item={item}
                order={i}
                onPlay={() => void player.playAt(index + 1 + i)}
                onMenu={() => {
                  setMenu(item.track)
                }}
              />
            ))}
          </ul>
        )}
        <Suspense fallback={null}>
          <RadioSection sortable={false} />
        </Suspense>
      </div>
      <TrackActions
        track={menu}
        onClose={() => {
          setMenu(null)
        }}
      />
    </aside>
  )
}

/** Morceau à suivre : toucher le joue ; clic droit / appui long ouvre son menu, comme ailleurs. */
function UpcomingRow({
  item,
  order,
  onPlay,
  onMenu,
}: {
  item: QueueItem
  order: number
  onPlay: () => void
  onMenu: () => void
}) {
  const longPress = useLongPress(onMenu)
  return (
    <li className="rise-in" style={{ ['--i' as string]: order }}>
      <button
        type="button"
        onClick={onPlay}
        {...longPress}
        className="press flex w-full items-center gap-3 rounded-2xl p-2 text-left hover:bg-white/6"
      >
        <Cover src={item.track.cover_small_url ?? item.track.cover_url} className="size-10" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{item.track.title}</span>
          <span className="block truncate text-xs text-[var(--color-fg-muted)]">{item.track.artist}</span>
        </span>
        <span className="font-mono text-xs text-[var(--color-fg-muted)] tabular-nums">
          {formatDuration(item.track.duration_s)}
        </span>
      </button>
    </li>
  )
}
