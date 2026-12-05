import { Heart, Pin, Shuffle } from 'lucide-react'

import { player } from '@/audio/controller'
import { shuffled } from '@/audio/queue'
import { TrackList, TrackListSkeleton } from '@/features/library/TrackList'
import { OfflineToggle } from '@/features/offline/Offline'
import { PlayAllButton } from '@/features/player/PlayAllButton'
import { formatLongDuration, plural } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useTracks } from '@/lib/queries'
import { EmptyState, GhostButton, Mosaic } from '@/ui/primitives'

/**
 * Favoris : playlist automatique (comme les « Titres likés »). Rien à synchroniser : son contenu
 * est la liste des morceaux marqués d'un cœur, du plus récent au plus ancien.
 */
export function FavoritesPage() {
  const favorites = useTracks({ view: 'favorites', limit: 500 })
  const tracks = favorites.data?.items ?? []
  const duration = tracks.reduce((sum, track) => sum + track.duration_s, 0)

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-6 pt-2 md:flex-row md:items-end md:pt-6">
        <div className="relative w-48 shrink-0 self-center md:w-56 md:self-auto">
          <div className="cover-in rounded-[1.75rem] bg-gradient-to-br from-[var(--color-violet-600)] via-[var(--color-magenta-500)] to-[var(--color-pink-300)] p-1.5 shadow-2xl shadow-[oklch(0.581_0.237_334.7/0.35)]">
            {tracks.length >= 4 ? (
              <Mosaic urls={tracks.map((track) => track.cover_url ?? '')} className="aspect-square w-full" />
            ) : (
              <div className="grid aspect-square place-items-center rounded-[1.4rem]">
                <Heart className="size-20 fill-white text-white" />
              </div>
            )}
          </div>
        </div>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-medium tracking-[0.2em] text-[var(--color-fg-muted)] uppercase">
            <Pin aria-hidden="true" className="size-3.5" /> {t('Playlist automatique', 'Auto playlist')}
          </p>
          <h1 className="display mt-2 text-5xl md:text-7xl">{t('Favoris', 'Favorites')}</h1>
          <p className="mt-2 text-sm text-[var(--color-fg-muted)]">
            {plural(tracks.length, t('morceau', 'track'), t('morceaux', 'tracks'))}
            {tracks.length ? ` · ${formatLongDuration(duration)}` : ''}
            {t(' · se remplit quand tu touches un cœur', ' · fills up when you tap a heart')}
          </p>
          {tracks.length > 0 && (
            <div className="mt-5 flex flex-wrap gap-2">
              <PlayAllButton context="favorites" tracks={tracks} />
              <GhostButton onClick={() => void player.playTracks(shuffled(tracks), 0, 'favorites')}>
                <Shuffle aria-hidden="true" className="size-4" />
                {t('Aléatoire', 'Shuffle')}
              </GhostButton>
              <OfflineToggle playlistId="favorites" name={t('Favoris', 'Favorites')} />
            </div>
          )}
        </div>
      </header>

      {favorites.isPending ? (
        <TrackListSkeleton rows={6} />
      ) : tracks.length === 0 ? (
        <EmptyState
          title={t('Aucun favori', 'No favorites')}
          body={t(
            'Touche le cœur d’un morceau : il apparaîtra ici.',
            'Tap the heart on a track and it will show up here.',
          )}
        />
      ) : (
        <TrackList tracks={tracks} numbered context="favorites" />
      )}
    </div>
  )
}
