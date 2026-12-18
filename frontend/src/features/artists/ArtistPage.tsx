import { Play, Shuffle } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'

import { player } from '@/audio/controller'
import { type RemoteTarget } from '@/audio/remote'
import { playSongs } from '@/features/catalog/playSongs'
import { SongRow } from '@/features/catalog/SongRow'
import { TrackActions } from '@/features/library/TrackActions'
import { TrackListSkeleton, TrackRow } from '@/features/library/TrackList'
import { RemoteActions } from '@/features/search/RemoteActions'
import { plural } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useArtistPage } from '@/lib/queries'
import type { Track } from '@/lib/types'
import { Cover, EmptyState, GhostButton, PrimaryButton } from '@/ui/primitives'

/** Titres populaires montrés d'abord ; le reste derrière « Voir tous les titres ». */
const POPULAR_SHOWN = 5

/**
 * Page d'artiste (D-043) : sa photo, ses titres (jouables même pas encore téléchargés : un toucher
 * télécharge et lance), tes titres de lui, ses albums et singles. Préparée en fond dès qu'on
 * l'écoute : elle s'ouvre instantanément.
 */
export function ArtistPage() {
  const { name = '' } = useParams()
  const page = useArtistPage(name)
  const [menu, setMenu] = useState<RemoteTarget | null>(null)
  const [trackMenu, setTrackMenu] = useState<Track | null>(null)
  const [allSongs, setAllSongs] = useState(false)

  if (page.isPending) return <TrackListSkeleton />
  if (page.isError)
    return (
      <EmptyState
        title={t('Artiste indisponible', 'Artist unavailable')}
        body={t('Réessaie dans un instant.', 'Try again in a moment.')}
      />
    )
  const data = page.data
  const context = `artist:${data.name}`
  const photo = data.photo_url ?? data.library[0]?.cover_large_url ?? data.songs[0]?.thumbnail ?? null
  const songs = allSongs ? data.songs : data.songs.slice(0, POPULAR_SHOWN)

  return (
    <section className="space-y-10">
      <header className="flex flex-col items-center gap-6 pt-4 text-center sm:flex-row sm:items-end sm:text-left">
        <Cover
          src={photo}
          eager
          rounded="rounded-full"
          className="cover-in size-44 shrink-0 shadow-2xl shadow-black/50 md:size-56"
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-[0.2em] text-[var(--color-pink-300)] uppercase">
            {t('Artiste', 'Artist')}
          </p>
          <h1 className="display mt-1 text-5xl break-words md:text-7xl">{data.name}</h1>
          <p className="mt-2 text-sm text-[var(--color-fg-muted)]">
            {[
              data.library.length
                ? `${plural(data.library.length, t('titre', 'track'), t('titres', 'tracks'))} ${t('dans ta bibliothèque', 'in your library')}`
                : null,
              data.found
                ? `${plural(data.songs.length, t('titre', 'track'), t('titres', 'tracks'))} ${t('sur YouTube Music', 'on YouTube Music')}`
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2 sm:justify-start">
            <PrimaryButton onClick={() => void playSongs(data.songs, context, false, data.library)}>
              <Play aria-hidden="true" className="size-4 fill-current" />
              {t('Lire', 'Play')}
            </PrimaryButton>
            <GhostButton onClick={() => void playSongs(data.songs, context, true, data.library)}>
              <Shuffle aria-hidden="true" className="size-4" />
              {t('Aléatoire', 'Shuffle')}
            </GhostButton>
          </div>
        </div>
      </header>

      {data.songs.length > 0 && (
        <section aria-label={t('Titres populaires', 'Popular tracks')}>
          <h2 className="display mb-3 text-[1.75rem] md:text-4xl">
            {t('Titres populaires', 'Popular tracks')}
          </h2>
          <ol className="space-y-0.5">
            {songs.map((song, i) => (
              <SongRow key={song.youtube_id} song={song} index={i + 1} onMenu={setMenu} showAlbum />
            ))}
          </ol>
          {data.songs.length > POPULAR_SHOWN && (
            <GhostButton
              className="mt-3"
              onClick={() => {
                setAllSongs((v) => !v)
              }}
            >
              {allSongs
                ? t('Voir moins', 'Show less')
                : t(
                    `Voir tous les titres (${String(data.songs.length)})`,
                    `See all tracks (${String(data.songs.length)})`,
                  )}
            </GhostButton>
          )}
        </section>
      )}

      {data.library.length > 0 && (
        <section aria-label={t('Dans ta bibliothèque', 'In your library')}>
          <h2 className="display mb-3 text-[1.75rem] md:text-4xl">
            {t('Dans ta bibliothèque', 'In your library')}
          </h2>
          <ul className="space-y-0.5">
            {data.library.map((track, index) => (
              <li key={track.id}>
                <TrackRow
                  track={track}
                  index={index + 1}
                  onMenu={() => {
                    setTrackMenu(track)
                  }}
                  onPlay={() => void player.playTrackOrToggle(data.library, index, context)}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {(
        [
          ['album', 'Albums'],
          ['single', t('Singles et EP', 'Singles & EPs')],
        ] as const
      ).map(([kind, heading]) => {
        const list = data.releases.filter((r) => r.kind === kind)
        if (!list.length) return null
        return (
          <section key={kind} aria-label={heading}>
            <h2 className="display mb-4 text-[1.75rem] md:text-4xl">{heading}</h2>
            <ul className="-mx-3 flex snap-x gap-4 overflow-x-auto px-3 pb-2 [scrollbar-width:none] md:-mx-4 md:px-4 [&::-webkit-scrollbar]:hidden">
              {list.map((release, i) => (
                <li
                  key={`${release.kind}-${release.browse_id ?? release.title}`}
                  className="rise-in w-40 shrink-0 snap-start md:w-48"
                  style={{ ['--i' as string]: i }}
                >
                  <Link
                    to={
                      release.browse_id
                        ? `/album/${release.browse_id}`
                        : `/search?q=${encodeURIComponent(`${data.name} ${release.title}`)}`
                    }
                    className="press group block"
                  >
                    <Cover
                      src={release.thumbnail}
                      rounded="rounded-[1.25rem]"
                      className="aspect-square w-full shadow-xl shadow-black/40 transition-transform duration-300 group-hover:-translate-y-1"
                    />
                    <span className="mt-2 block truncate font-medium">{release.title}</span>
                    <span className="block truncate text-sm text-[var(--color-fg-muted)]">
                      {release.year ?? ''}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )
      })}

      {data.description && (
        <section
          aria-label={t('À propos', 'About')}
          className="glass max-w-3xl rounded-[var(--radius-card)] p-5 md:p-6"
        >
          <h2 className="mb-2 text-lg font-semibold">{t('À propos', 'About')}</h2>
          <p className="line-clamp-6 text-sm leading-relaxed whitespace-pre-line text-[var(--color-fg-muted)]">
            {data.description}
          </p>
        </section>
      )}

      {!data.found && data.library.length === 0 && (
        <EmptyState
          title={t('Artiste introuvable', 'Artist not found')}
          body={t(
            'YouTube Music ne connaît pas d’artiste à ce nom.',
            'YouTube Music has no artist by that name.',
          )}
        />
      )}

      <RemoteActions
        target={menu}
        onClose={() => {
          setMenu(null)
        }}
      />
      <TrackActions
        track={trackMenu}
        onClose={() => {
          setTrackMenu(null)
        }}
      />
    </section>
  )
}
