import { ChevronUp, ListMusic } from 'lucide-react'
import { useRef, useState, type CSSProperties } from 'react'

import { player } from '@/audio/controller'
import { t } from '@/lib/i18n'
import type { Track } from '@/lib/types'
import { currentTrack, usePlayer } from '@/stores/player'
import { CastButton } from '@/features/cast/CastButton'
import { TogetherButton } from '@/features/together/Together'
import { TrackActions } from '@/features/library/TrackActions'
import { Cover, IconButton } from '@/ui/primitives'
import { mergeHandlers, useLongPress } from '@/ui/useLongPress'

import { PlayPauseButton, SeekBar, ShuffleRepeat, TransportButtons, VolumeControl } from './Controls'
import { useNeighbors } from './useNeighbors'
import { SETTLE_MS, useSwipe } from './useSwipe'

const SLIDE_GAP_PX = 16

/** Barre de lecture « pilule de verre », persistante en bas d'écran. */
export function PlayerBar() {
  const track = usePlayer((s) => currentTrack(s))
  const position = usePlayer((s) => s.position)
  const setFullscreen = usePlayer((s) => s.setFullscreen)
  const percent = track ? Math.min(100, (position / track.duration_s) * 100) : 0
  const strip = useRef<HTMLDivElement>(null)
  const { previous, next } = useNeighbors()
  // Pilule : glisser à gauche = suivant, à droite = précédent ; le voisin arrive collé derrière.
  const swipe = useSwipe({
    onLeft: () => void player.next(),
    onRight: () => void player.previous(true),
    slideWidth: () => (strip.current?.offsetWidth ?? 0) + SLIDE_GAP_PX,
    canLeft: next !== null,
    canRight: previous !== null,
  })
  // Appui long / clic droit sur la pilule : le menu du morceau en cours, comme dans les listes.
  const [menu, setMenu] = useState<Track | null>(null)
  const press = useLongPress(() => {
    if (track) setMenu(track)
  })

  return (
    <div
      className="player-dock fixed inset-x-3 bottom-[calc(var(--edge-bottom)+4.5rem)] z-20 md:inset-x-4 md:bottom-4"
      role="region"
      aria-label={t('Lecteur', 'Player')}
    >
      <div
        {...mergeHandlers(swipe.bind, press)}
        // Mobile : pilule flottante. PC : lecteur ancré pleine largeur, en trois zones.
        className="glass-bar relative mx-auto flex h-16 items-center gap-3 overflow-hidden select-none [-webkit-touch-callout:none] rounded-[var(--radius-pill)] pr-2 pl-2 shadow-2xl shadow-black/40 md:grid md:h-20 md:max-w-[1680px] md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)] md:gap-6 md:rounded-[1.75rem] md:px-4"
      >
        {/* Progression fine (mobile) */}
        <div
          aria-hidden="true"
          className="absolute inset-x-6 bottom-0 h-0.5 overflow-hidden rounded-full md:hidden"
        >
          <div className="h-full bg-[var(--color-accent)]" style={{ width: `${percent}%` }} />
        </div>

        <button
          type="button"
          disabled={!track}
          onClick={() => {
            setFullscreen(true)
          }}
          aria-label={
            track
              ? t(`Ouvrir le lecteur : ${track.title}`, `Open player: ${track.title}`)
              : t('Rien en lecture', 'Nothing playing')
          }
          className="relative flex min-w-0 flex-1 overflow-hidden rounded-[var(--radius-pill)] text-left"
        >
          <div
            ref={strip}
            className="relative w-full"
            style={{
              transform: `translateX(${String(swipe.offset.x)}px)`,
              transition: swipe.dragging ? 'none' : `transform ${String(SETTLE_MS)}ms var(--ease-out-soft)`,
            }}
          >
            <TrackChip track={track} />
            {previous && (
              <TrackChip
                track={previous}
                aria-hidden
                className={`absolute top-0 ${swipe.offset.x !== 0 ? '' : 'invisible'}`}
                style={{ right: `calc(100% + ${String(SLIDE_GAP_PX)}px)` }}
              />
            )}
            {next && (
              <TrackChip
                track={next}
                aria-hidden
                className={`absolute top-0 ${swipe.offset.x !== 0 ? '' : 'invisible'}`}
                style={{ left: `calc(100% + ${String(SLIDE_GAP_PX)}px)` }}
              />
            )}
          </div>
        </button>

        <div className="hidden min-w-0 items-center gap-3 md:flex">
          <TransportButtons />
          <div className="min-w-0 flex-1">
            <SeekBar />
          </div>
        </div>

        <div className="hidden items-center justify-end md:flex">
          {/* Aléatoire / Répéter seulement si la place le permet (sinon : lecteur plein écran). */}
          <div className="hidden items-center gap-3 lg:flex">
            <div className="hidden min-[1400px]:flex">
              <ShuffleRepeat />
            </div>
            <VolumeControl />
          </div>
          <CastButton />
          <TogetherButton />
          <IconButton
            label={t('Ouvrir le lecteur', 'Open player')}
            disabled={!track}
            onClick={() => {
              setFullscreen(true)
            }}
          >
            <ListMusic className="size-5" />
          </IconButton>
        </div>

        {/* Mobile : lecture/pause + ouverture plein écran */}
        <div className="flex items-center gap-1 md:hidden">
          <PlayPauseButton />
          <IconButton
            label={t('Ouvrir le lecteur', 'Open player')}
            disabled={!track}
            onClick={() => {
              setFullscreen(true)
            }}
          >
            <ChevronUp className="size-5" />
          </IconButton>
        </div>
      </div>
      <TrackActions
        track={menu}
        onClose={() => {
          setMenu(null)
        }}
      />
    </div>
  )
}

/** Pochette + titre (morceau en cours, ou voisin aperçu pendant le swipe). */
function TrackChip({
  track,
  className = '',
  style,
  'aria-hidden': ariaHidden,
}: {
  track: Track | null
  className?: string
  style?: CSSProperties
  'aria-hidden'?: boolean
}) {
  return (
    <span aria-hidden={ariaHidden} className={`flex w-full items-center gap-3 ${className}`} style={style}>
      <Cover
        src={track?.cover_small_url ?? track?.cover_url}
        eager={ariaHidden === true}
        className="size-12 shrink-0 rounded-full md:size-13"
        rounded="rounded-full"
      />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">
          {track?.title ?? t('Rien en lecture', 'Nothing playing')}
        </span>
        <span className="block truncate text-xs text-[var(--color-fg-muted)]">
          {track?.artist ?? t('Choisis un morceau', 'Pick a track')}
        </span>
      </span>
    </span>
  )
}
