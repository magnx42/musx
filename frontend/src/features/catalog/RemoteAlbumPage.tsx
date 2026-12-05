import { Play, Shuffle } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'

import { type RemoteTarget } from '@/audio/remote'
import { RemoteActions } from '@/features/search/RemoteActions'
import { formatLongDuration, mainArtist, plural } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useAlbumPage } from '@/lib/queries'
import { Cover, EmptyState, GhostButton, PrimaryButton } from '@/ui/primitives'
import { TrackListSkeleton } from '@/features/library/TrackList'

import { playSongs } from './playSongs'
import { SongRow } from './SongRow'

/** Album YouTube Music (D-048) : pochette, pistes jouables même pas encore téléchargées. */
export function RemoteAlbumPage() {
  const { browseId = '' } = useParams()
  const album = useAlbumPage(browseId)
  const [menu, setMenu] = useState<RemoteTarget | null>(null)

  if (album.isPending) return <TrackListSkeleton />
  if (album.isError)
    return (
      <EmptyState
        title={t('Album introuvable', 'Album not found')}
        body={t(
          'Il a peut-être été retiré de YouTube Music.',
          'It may have been removed from YouTube Music.',
        )}
      />
    )
  const data = album.data
  const context = `album-yt:${data.browse_id}`
  const ready = data.tracks.filter((song) => song.track).length
  const artist = data.artists[0]

  return (
    <section className="space-y-8">
      <header className="flex flex-col items-center gap-6 pt-4 text-center sm:flex-row sm:items-end sm:text-left">
        <Cover
          src={data.cover_url}
          eager
          rounded="rounded-[1.75rem]"
          className="cover-in size-52 shrink-0 shadow-2xl shadow-black/50 md:size-60"
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-[0.2em] text-[var(--color-pink-300)] uppercase">
            {data.kind}
          </p>
          <h1 className="display mt-1 text-4xl break-words md:text-6xl">{data.title}</h1>
          <p className="mt-2 text-sm text-[var(--color-fg-muted)]">
            {artist && (
              <Link
                to={`/library/artist/${encodeURIComponent(mainArtist(artist))}`}
                className="font-medium text-[var(--color-fg)] underline-offset-4 hover:underline"
              >
                {data.artists.join(', ')}
              </Link>
            )}
            {[
              data.year,
              plural(data.tracks.length, t('titre', 'track'), t('titres', 'tracks')),
              data.duration_s ? formatLongDuration(data.duration_s) : null,
              ready ? t(`${String(ready)} déjà prêt${ready > 1 ? 's' : ''}`, `${String(ready)} ready`) : null,
            ]
              .filter(Boolean)
              .map((part) => ` · ${String(part)}`)
              .join('')}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2 sm:justify-start">
            <PrimaryButton onClick={() => void playSongs(data.tracks, context, false)}>
              <Play aria-hidden="true" className="size-4 fill-current" />
              {t('Lire', 'Play')}
            </PrimaryButton>
            <GhostButton onClick={() => void playSongs(data.tracks, context, true)}>
              <Shuffle aria-hidden="true" className="size-4" />
              {t('Aléatoire', 'Shuffle')}
            </GhostButton>
          </div>
        </div>
      </header>

      <ol aria-label={t('Pistes', 'Tracks')} className="space-y-0.5">
        {data.tracks.map((song, i) => (
          <SongRow key={song.youtube_id} song={song} index={i + 1} onMenu={setMenu} inAlbum />
        ))}
      </ol>

      <RemoteActions
        target={menu}
        onClose={() => {
          setMenu(null)
        }}
      />
    </section>
  )
}
