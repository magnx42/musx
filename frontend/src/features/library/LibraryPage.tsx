import { Search } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { Link, NavLink, useParams, useSearchParams } from 'react-router'

import { PlaylistsGrid, PlaylistsRow } from '@/features/playlists/PlaylistsPage'
import { plural } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useAlbums, useArtists, useTracks, type TrackQuery } from '@/lib/queries'
import { Cover, EmptyState, PrimaryButton, Skeleton, inputClass } from '@/ui/primitives'

import { TrackList, TrackListSkeleton } from './TrackList'

const TABS = [
  { slug: 'tracks', label: t('Morceaux', 'Tracks') },
  { slug: 'artists', label: t('Artistes', 'Artists') },
  { slug: 'albums', label: 'Albums' },
  { slug: 'playlists', label: 'Playlists' },
  { slug: 'favorites', label: t('Favoris', 'Favorites') },
  { slug: 'recent', label: t('Récents', 'Recent') },
  { slug: 'most-played', label: t('Plus écoutés', 'Most played') },
] as const

type Tab = (typeof TABS)[number]['slug']

export function LibraryPage() {
  const { tab = 'tracks' } = useParams<{ tab: Tab }>()
  return (
    <section className="space-y-5">
      <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">{t('Bibliothèque', 'Library')}</h1>
      <nav
        aria-label={t('Vues de la bibliothèque', 'Library views')}
        className="-mx-3 overflow-x-auto px-3 [scrollbar-width:none]"
      >
        <ul className="flex gap-2">
          {TABS.map((entry) => (
            <li key={entry.slug}>
              <NavLink
                to={`/library/${entry.slug}`}
                className={({ isActive }) =>
                  `flex h-10 items-center rounded-full px-4 text-sm whitespace-nowrap transition-colors ${
                    isActive || (entry.slug === 'tracks' && tab === 'tracks')
                      ? 'bg-[var(--color-fg)] text-[var(--color-night-950)]'
                      : 'bg-white/8 text-[var(--color-fg-muted)] hover:bg-white/14'
                  }`
                }
              >
                {entry.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      {tab === 'artists' && <ArtistsGrid />}
      {tab === 'albums' && <AlbumsGrid />}
      {tab === 'playlists' && <PlaylistsGrid />}
      {tab === 'tracks' && (
        <>
          <PlaylistsRow />
          <section aria-labelledby="library-tracks" className="space-y-3">
            <h2 id="library-tracks" className="text-xl font-semibold tracking-tight">
              {t('Morceaux', 'Tracks')}
            </h2>
            <TracksView view="all" />
          </section>
        </>
      )}
      {tab === 'favorites' && <TracksView view="favorites" />}
      {tab === 'recent' && <TracksView view="recent" />}
      {tab === 'most-played' && <TracksView view="most_played" />}
    </section>
  )
}

const EMPTY: Record<NonNullable<TrackQuery['view']>, { title: string; body: string }> = {
  all: {
    title: t('Bibliothèque vide', 'Library is empty'),
    body: t(
      'Cherche un morceau et télécharge-le pour commencer.',
      'Search for a track and download it to get started.',
    ),
  },
  favorites: {
    title: t('Aucun favori', 'No favorites'),
    body: t(
      'Touche le cœur d’un morceau pour le retrouver ici.',
      'Tap the heart on a track to find it here.',
    ),
  },
  recent: {
    title: t('Rien de récent', 'Nothing recent'),
    body: t('Les derniers morceaux ajoutés apparaîtront ici.', 'Recently added tracks will show up here.'),
  },
  most_played: {
    title: t('Pas encore d’écoute', 'No plays yet'),
    body: t('Tes morceaux les plus écoutés apparaîtront ici.', 'Your most played tracks will show up here.'),
  },
}

function TracksView({ view }: { view: NonNullable<TrackQuery['view']> }) {
  const [params, setParams] = useSearchParams()
  const [filter, setFilter] = useState(params.get('q') ?? '')
  // Recherche instantanée : la requête suit la frappe sans bloquer la saisie.
  const deferred = useDeferredValue(filter.trim())
  const sort = (params.get('sort') ?? 'added') as NonNullable<TrackQuery['sort']>
  const tracks = useTracks({ view, sort, ...(deferred ? { q: deferred } : {}), limit: 2000 })

  return (
    <div className="space-y-4">
      <div className="flex gap-2 sm:gap-3">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-4 z-10 size-4 -translate-y-1/2 text-[var(--color-fg-muted)]"
          />
          <input
            type="search"
            aria-label={t('Filtrer la bibliothèque', 'Filter library')}
            placeholder={t('Filtrer par titre, artiste, album', 'Filter by title, artist, album')}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
            }}
            className={`${inputClass} pl-11`}
          />
        </div>
        {view === 'all' && (
          <label className="flex shrink-0 items-center gap-2 text-sm text-[var(--color-fg-muted)]">
            <span className="sr-only sm:not-sr-only">{t('Trier', 'Sort')}</span>
            <select
              value={sort}
              onChange={(e) => {
                params.set('sort', e.target.value)
                setParams(params, { replace: true })
              }}
              className={`${inputClass} w-auto`}
            >
              <option value="added">{t('Date d’ajout', 'Date added')}</option>
              <option value="played">{t('Écoutés récemment', 'Recently played')}</option>
              <option value="plays">{t('Plus écoutés', 'Most played')}</option>
              <option value="title">{t('Titre', 'Title')}</option>
              <option value="artist">{t('Artiste', 'Artist')}</option>
              <option value="album">Album</option>
            </select>
          </label>
        )}
      </div>

      {tracks.isPending && <TrackListSkeleton />}
      {tracks.data && (
        <>
          <p className="text-sm text-[var(--color-fg-muted)]">
            {plural(tracks.data.total, t('morceau', 'track'), t('morceaux', 'tracks'))}
          </p>
          {tracks.data.items.length === 0 ? (
            deferred ? (
              <EmptyState
                title={t('Aucun résultat', 'No results')}
                body={t(
                  `Rien dans ta bibliothèque pour « ${deferred} ».`,
                  `Nothing in your library for “${deferred}”.`,
                )}
              />
            ) : (
              <EmptyState
                {...EMPTY[view]}
                action={
                  view === 'all' ? (
                    <Link to="/search">
                      <PrimaryButton>{t('Rechercher', 'Search')}</PrimaryButton>
                    </Link>
                  ) : undefined
                }
              />
            )
          ) : (
            <TrackList tracks={tracks.data.items} />
          )}
        </>
      )}
    </div>
  )
}

function GridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" aria-busy="true">
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="aspect-square w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ))}
    </div>
  )
}

function ArtistsGrid() {
  const artists = useArtists()
  if (artists.isPending) return <GridSkeleton />
  if (!artists.data?.length)
    return (
      <EmptyState
        title={t('Aucun artiste', 'No artists')}
        body={t('Ils apparaîtront avec tes morceaux.', 'They will show up with your tracks.')}
      />
    )
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {artists.data.map((a) => (
        <li key={a.name}>
          <Link to={`/library/artist/${encodeURIComponent(a.name)}`} className="group block text-center">
            <Cover
              src={a.cover_url}
              rounded="rounded-full"
              className="aspect-square w-full transition-transform duration-300 group-hover:scale-[1.03]"
            />
            <p className="mt-2 truncate font-medium">{a.name}</p>
            <p className="text-sm text-[var(--color-fg-muted)]">
              {plural(a.track_count, t('morceau', 'track'), t('morceaux', 'tracks'))}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function AlbumsGrid() {
  const albums = useAlbums()
  if (albums.isPending) return <GridSkeleton />
  if (!albums.data?.length)
    return (
      <EmptyState
        title={t('Aucun album', 'No albums')}
        body={t(
          'Les albums renseignés apparaîtront ici.',
          'Albums from your track details will show up here.',
        )}
      />
    )
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {albums.data.map((a) => (
        <li key={`${a.album}-${a.artist}`}>
          <Link to={`/library/album/${encodeURIComponent(a.album)}`} className="group block">
            <Cover
              src={a.cover_url}
              className="aspect-square w-full transition-transform duration-300 group-hover:scale-[1.03]"
            />
            <p className="mt-2 truncate font-medium">{a.album}</p>
            <p className="truncate text-sm text-[var(--color-fg-muted)]">
              {a.artist}
              {a.year ? ` · ${a.year}` : ''}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function AlbumPage() {
  const { name = '' } = useParams()
  const tracks = useTracks({ album: name, limit: 500 })
  const first = tracks.data?.items[0]
  return (
    <CollectionPage
      eyebrow="Album"
      title={name}
      subtitle={first ? [first.album_artist ?? first.artist, first.year].filter(Boolean).join(' · ') : ''}
      cover={first?.cover_url ?? null}
      tracks={tracks}
      numbered
    />
  )
}

function CollectionPage({
  eyebrow,
  title,
  subtitle,
  cover,
  roundCover = false,
  numbered = false,
  tracks,
}: {
  eyebrow: string
  title: string
  subtitle?: string
  cover: string | null
  roundCover?: boolean
  numbered?: boolean
  tracks: ReturnType<typeof useTracks>
}) {
  return (
    <section className="space-y-6">
      <header className="flex flex-col items-start gap-5 sm:flex-row sm:items-end">
        <Cover
          src={cover}
          rounded={roundCover ? 'rounded-full' : 'rounded-3xl'}
          className="size-40 shadow-2xl shadow-black/50 md:size-52"
        />
        <div className="min-w-0">
          <p className="text-sm tracking-wide text-[var(--color-pink-300)] uppercase">{eyebrow}</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight break-words md:text-5xl">{title}</h1>
          <p className="mt-2 text-sm text-[var(--color-fg-muted)]">
            {[
              subtitle,
              tracks.data ? plural(tracks.data.total, t('morceau', 'track'), t('morceaux', 'tracks')) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      </header>
      {tracks.isPending && <TrackListSkeleton />}
      {tracks.data && <TrackList tracks={tracks.data.items} numbered={numbered} />}
    </section>
  )
}
