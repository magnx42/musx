import { Heart, MoreHorizontal, Play } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { player } from '@/audio/controller'
import { formatDuration } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useSetFavorite } from '@/lib/queries'
import type { Track } from '@/lib/types'
import { currentTrack, usePlayer } from '@/stores/player'
import { toast } from '@/stores/toasts'
import { Cover, IconButton, Skeleton } from '@/ui/primitives'
import { useLongPress } from '@/ui/useLongPress'

import { TrackActions } from './TrackActions'

export function TrackListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <ul className="space-y-1" aria-busy="true" aria-label={t('Chargement', 'Loading')}>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 p-2">
          <Skeleton className="size-12" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-1/4" />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function TrackList({
  tracks,
  numbered = false,
  renderExtra,
  context = null,
}: {
  tracks: Track[]
  numbered?: boolean
  /** Source de la file lancée depuis cette liste (lecture/pause de « Tout lire »). */
  context?: string | null
  renderExtra?: (track: Track, index: number) => ReactNode
}) {
  const [menuTrack, setMenuTrack] = useState<Track | null>(null)
  return (
    <>
      <ul className="space-y-0.5">
        {tracks.map((track, index) => (
          <TrackRow
            key={track.id}
            track={track}
            index={numbered ? index + 1 : null}
            order={index}
            onPlay={() => void player.playTracks(tracks, index, context)}
            onMenu={() => {
              setMenuTrack(track)
            }}
            extra={renderExtra?.(track, index)}
          />
        ))}
      </ul>
      <TrackActions
        track={menuTrack}
        onClose={() => {
          setMenuTrack(null)
        }}
      />
    </>
  )
}

export function TrackRow({
  track,
  index,
  onMenu,
  onPlay,
  extra,
  handle,
  order,
  compactOnMobile = false,
}: {
  track: Track
  index: number | null
  /** Rang d'apparition (cascade d'entrée, 12 premiers seulement). */
  order?: number
  onMenu: () => void
  onPlay: () => void
  extra?: ReactNode
  handle?: ReactNode
  /** Ligne chargée (poignée, retrait) : sur mobile, le cœur passe dans le menu « … » pour laisser
   * la place au titre. */
  compactOnMobile?: boolean
}) {
  const favorite = useSetFavorite()
  const isCurrent = usePlayer((s) => currentTrack(s)?.id === track.id)
  const isPlaying = usePlayer((s) => s.playing) && isCurrent
  const subtitle = [track.artist, track.album].filter(Boolean).join(' · ')
  // Chaque ajout aux favoris rejoue le « pop » du cœur (clé qui change).
  const [pop, setPop] = useState(0)
  // Appui long (ou clic droit) sur la ligne : menu d'actions, comme le bouton « … ».
  const longPress = useLongPress(onMenu)
  return (
    <li
      className={`group flex items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-white/5 ${
        isCurrent ? 'bg-white/6' : ''
      } ${order !== undefined ? 'rise-in' : ''}`}
      style={order !== undefined ? { ['--i' as string]: order } : undefined}
    >
      {handle}
      {/* Toute la zone titre est un bouton : un tap lance le morceau. */}
      <button
        type="button"
        {...longPress}
        onClick={onPlay}
        aria-label={t(`Lire ${track.title}`, `Play ${track.title}`)}
        aria-current={isCurrent ? 'true' : undefined}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left"
      >
        {index !== null && (
          <span className="w-6 shrink-0 text-right font-mono text-sm text-[var(--color-fg-muted)] tabular-nums">
            {index}
          </span>
        )}
        <span className="relative shrink-0">
          <Cover src={track.cover_small_url ?? track.cover_url} className="size-12" />
          <span
            aria-hidden="true"
            className={`absolute inset-0 grid place-items-center rounded-xl bg-black/45 transition-opacity ${
              isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            {isPlaying ? <Equalizer /> : <Play className="size-5 translate-x-px fill-white text-white" />}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate font-medium ${isCurrent ? 'text-[var(--color-pink-300)]' : ''}`}>
            {track.title}
          </span>
          <span className="block truncate text-sm text-[var(--color-fg-muted)]">{subtitle}</span>
        </span>
      </button>
      {extra}
      <span className="hidden font-mono text-xs text-[var(--color-fg-muted)] tabular-nums sm:inline">
        {formatDuration(track.duration_s)}
      </span>
      <span className={compactOnMobile ? 'hidden sm:contents' : 'contents'}>
        <IconButton
          label={
            track.favorite
              ? t('Retirer des favoris', 'Remove from favorites')
              : t('Ajouter aux favoris', 'Add to favorites')
          }
          active={track.favorite}
          onClick={() => {
            if (!track.favorite) setPop((n) => n + 1)
            favorite.mutate(
              { id: track.id, favorite: !track.favorite },
              {
                onError: (e) => {
                  toast.error(e.message)
                },
              },
            )
          }}
        >
          <span key={pop} className={`relative grid place-items-center ${pop ? 'heart-pop' : ''}`}>
            {pop > 0 && (
              <span
                aria-hidden="true"
                className="heart-burst absolute size-8 rounded-full border-2 border-[var(--color-pink-300)]"
              />
            )}
            <Heart className={`size-5 ${track.favorite ? 'fill-current' : ''}`} />
          </span>
        </IconButton>
      </span>
      <IconButton label={t(`Actions pour ${track.title}`, `Actions for ${track.title}`)} onClick={onMenu}>
        <MoreHorizontal className="size-5" />
      </IconButton>
    </li>
  )
}

/** Petites barres animées « en lecture » (figées si l'utilisateur réduit les animations). */
function Equalizer() {
  return (
    <span className="flex h-4 items-end gap-0.5">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="eq-bar w-1 rounded-full bg-white"
          style={{ animationDelay: `${i * 140}ms` }}
        />
      ))}
    </span>
  )
}
