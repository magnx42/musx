import { ChevronRight, Heart, Pause, Play } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'

import { player } from '@/audio/controller'
import { useMe } from '@/features/auth/auth'
import { api } from '@/lib/api'
import { plural } from '@/lib/format'
import { t } from '@/lib/i18n'
import { usePlaylists, useTracks } from '@/lib/queries'
import type { PlaylistDetail, Track, TrackPage } from '@/lib/types'
import { Cover, EmptyState, Mosaic, PrimaryButton, Skeleton } from '@/ui/primitives'

import { TrackActions } from '@/features/library/TrackActions'
import { PlaylistActions, type PlaylistTarget } from '@/features/playlists/PlaylistActions'
import { useSourceState, useTrackState } from '@/features/player/usePlayState'
import { useLongPress } from '@/ui/useLongPress'

import { Coverflow, type CoverflowItem } from './Coverflow'
import { DiscoverButton } from './DiscoverButton'
import { MixesShelf } from '@/features/mixes/Mixes'
import { FriendsListeningShelf } from '@/features/social/Listening'
import { Recommendations } from './Recommendations'
import { WrappedBanner } from './WrappedBanner'

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 5) return t('Bonne nuit', 'Good evening')
  if (hour < 12) return t('Bonjour', 'Good morning')
  if (hour < 18) return t('Bon après-midi', 'Good afternoon')
  return t('Bonsoir', 'Good evening')
}

async function loadFavorites(): Promise<Track[]> {
  return (await api.get<TrackPage>('/api/tracks?view=favorites&limit=500')).items
}

async function loadPlaylist(id: number): Promise<Track[]> {
  return (await api.get<PlaylistDetail>(`/api/playlists/${String(id)}`)).items.map((i) => i.track)
}

function trackItems(tracks: Track[], onMenu: (track: Track) => void): CoverflowItem[] {
  return tracks.map((track) => ({
    key: `track:${String(track.id)}`,
    title: track.title,
    subtitle: track.artist,
    cover: track.cover_url,
    // Sans contexte : le morceau, puis une suite « radio » aléatoire de morceaux similaires.
    onPlay: () => void player.playRadio(track),
    source: { kind: 'track', id: track.id },
    onMenu: () => {
      onMenu(track)
    },
  }))
}

export function HomePage() {
  const me = useMe()
  const recent = useTracks({ view: 'recent', limit: 40 })
  const top = useTracks({ view: 'most_played', limit: 12 })
  const favorites = useTracks({ view: 'favorites', limit: 4 })
  const playlists = usePlaylists()
  const isEmpty = recent.data?.total === 0
  const [menuTrack, setMenuTrack] = useState<Track | null>(null)
  const [menuPlaylist, setMenuPlaylist] = useState<PlaylistTarget | null>(null)
  const recentItems = recent.data?.items ?? []

  // Haut de page : les morceaux les plus écoutés par CE compte (ses écoutes à lui), avec ses
  // playlists glissées entre eux (Favoris d'abord). Sans écoute encore : les derniers ajouts.
  const flow = useMemo(() => {
    const played = top.data?.items ?? []
    const tracks = trackItems(played.length ? played : (recent.data?.items ?? []).slice(0, 12), setMenuTrack)
    const lists: CoverflowItem[] = []
    const favoriteCount = favorites.data?.total ?? 0
    if (favoriteCount > 0) {
      lists.push({
        key: 'favorites',
        onMenu: () => {
          setMenuPlaylist({ kind: 'favorites' })
        },
        title: t('Favoris', 'Favorites'),
        subtitle: `${t('Playlist automatique', 'Auto playlist')} · ${plural(favoriteCount, t('morceau', 'track'), t('morceaux', 'tracks'))}`,
        cover: favorites.data?.items[0]?.cover_url ?? null,
        to: '/playlists/favoris',
        source: { kind: 'context', key: 'favorites' },
        onPlay: () => void player.playOrToggle('favorites', loadFavorites),
      })
    }
    for (const p of playlists.data ?? []) {
      lists.push({
        key: `playlist:${String(p.id)}`,
        onMenu: () => {
          setMenuPlaylist({ kind: 'playlist', id: p.id, name: p.name, isOwner: p.is_owner })
        },
        title: p.name,
        subtitle: `Playlist · ${plural(p.track_count, t('morceau', 'track'), t('morceaux', 'tracks'))}`,
        cover: p.image_url ?? p.cover_urls[0] ?? null,
        to: `/playlists/${String(p.id)}`,
        source: { kind: 'context', key: `playlist:${String(p.id)}` },
        onPlay: () => void player.playOrToggle(`playlist:${String(p.id)}`, () => loadPlaylist(p.id)),
      })
    }
    // Une playlist tous les deux morceaux, le reste des playlists à la fin.
    const out: CoverflowItem[] = []
    tracks.forEach((item, i) => {
      out.push(item)
      if (i % 2 === 1 && lists.length) out.push(lists.shift() as CoverflowItem)
    })
    return [...out, ...lists]
  }, [top.data, recent.data, favorites.data, playlists.data])

  return (
    <div className="space-y-10 md:space-y-14">
      <header className="pt-2 md:pt-6">
        <p className="text-sm text-[var(--color-fg-muted)]">
          {greeting()} {me.data?.username}
        </p>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-4">
          <h1 className="display text-[2.75rem] md:text-7xl">{t('Ma musique', 'My music')}</h1>
          <DiscoverButton />
        </div>
      </header>

      {isEmpty && (
        <EmptyState
          title={t('Ta bibliothèque est vide', 'Your library is empty')}
          body={t(
            'Cherche un morceau, télécharge-le en un clic, ou importe une liste entière.',
            'Search for a track, download it in one tap, or import a whole list.',
          )}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link to="/search">
                <PrimaryButton>{t('Rechercher', 'Search')}</PrimaryButton>
              </Link>
              <Link
                to="/import"
                className="inline-flex h-11 items-center rounded-[var(--radius-pill)] bg-white/8 px-5 text-sm hover:bg-white/14"
              >
                {t('Importer une liste', 'Import a list')}
              </Link>
            </div>
          }
        />
      )}

      {recent.isPending && <Skeleton className="mx-auto aspect-square w-44 md:w-60" />}
      {flow.length > 0 && (
        <section aria-label={t('Tes plus écoutés', 'Your most played')} className="rise-in">
          <Coverflow items={flow} />
        </section>
      )}

      <WrappedBanner />
      <FriendsListeningShelf />
      <MixesShelf />
      <Recommendations />

      {(favorites.data?.total ?? 0) > 0 && (
        <FavoritesCard
          onMenu={() => {
            setMenuPlaylist({ kind: 'favorites' })
          }}
          total={favorites.data?.total ?? 0}
          covers={(favorites.data?.items ?? []).map((track) => track.cover_url ?? '')}
        />
      )}

      {!isEmpty && recentItems.length > 0 && (
        <Section title={t('Ajoutés récemment', 'Recently added')} to="/library/recent">
          <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
            {recentItems.slice(0, 12).map((track, i) => (
              <RecentCard
                key={track.id}
                track={track}
                order={i}
                onPlay={() => void player.playRadio(track)}
                onMenu={() => {
                  setMenuTrack(track)
                }}
              />
            ))}
          </ul>
        </Section>
      )}

      <TrackActions
        track={menuTrack}
        onClose={() => {
          setMenuTrack(null)
        }}
      />
      <PlaylistActions
        target={menuPlaylist}
        onClose={() => {
          setMenuPlaylist(null)
        }}
      />
    </div>
  )
}

function RecentCard({
  track,
  order,
  onPlay,
  onMenu,
}: {
  track: Track
  order: number
  onPlay: () => void
  onMenu: () => void
}) {
  const longPress = useLongPress(onMenu)
  const { playing } = useTrackState(track.id)
  return (
    <li className="rise-in" style={{ ['--i' as string]: order }}>
      <button
        type="button"
        {...longPress}
        onClick={onPlay}
        aria-label={
          playing
            ? t(`Mettre en pause ${track.title}`, `Pause ${track.title}`)
            : t(`Lire ${track.title}`, `Play ${track.title}`)
        }
        className="press focus-card group block w-full text-left"
      >
        <span className="relative block">
          <Cover
            src={track.cover_url}
            rounded="rounded-[1.25rem]"
            className="focus-target aspect-square w-full shadow-xl shadow-black/40 transition-transform duration-300 group-hover:-translate-y-1"
          />
          <span
            className={`absolute right-2 bottom-2 grid size-11 place-items-center rounded-full bg-[var(--color-accent)] shadow-lg transition-[opacity,transform] duration-200 group-hover:translate-y-0 group-hover:opacity-100 ${
              playing ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0'
            }`}
          >
            {playing ? (
              <Pause className="size-5 fill-white text-white" />
            ) : (
              <Play className="size-5 translate-x-px fill-white text-white" />
            )}
          </span>
        </span>
        <span className="mt-2 block truncate font-medium">{track.title}</span>
        <span className="block truncate text-sm text-[var(--color-fg-muted)]">{track.artist}</span>
      </button>
    </li>
  )
}

function Section({ title, to, children }: { title: string; to: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="mb-4 flex items-baseline justify-between">
        <h2 className="display text-[1.75rem] md:text-4xl">{title}</h2>
        <Link
          to={to}
          className="flex items-center gap-0.5 text-sm text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
        >
          {t('Tout voir', 'See all')}
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      </div>
      {children}
    </section>
  )
}

/** Carte Favoris (playlist automatique) : dégradé de la marque, mosaïque, lecture directe. */
function FavoritesCard({ total, covers, onMenu }: { total: number; covers: string[]; onMenu: () => void }) {
  const longPress = useLongPress(onMenu)
  const { playing: favoritesPlaying } = useSourceState('favorites')
  return (
    <section aria-label={t('Favoris', 'Favorites')} className="rise-in">
      <Link
        to="/playlists/favoris"
        {...longPress}
        className="press group relative flex items-center gap-5 overflow-hidden rounded-[var(--radius-card)] bg-gradient-to-br from-[var(--color-violet-600)] via-[var(--color-magenta-500)] to-[var(--color-pink-300)] p-5 shadow-2xl shadow-[oklch(0.581_0.237_334.7/0.35)] md:p-7"
      >
        <Mosaic
          urls={covers.filter(Boolean)}
          className="size-24 shrink-0 shadow-xl shadow-black/40 md:size-32"
        />
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-medium tracking-[0.2em] uppercase opacity-85">
            <Heart aria-hidden="true" className="size-3.5 fill-current" />{' '}
            {t('Playlist automatique', 'Auto playlist')}
          </p>
          <p className="display mt-1 text-4xl md:text-5xl">{t('Favoris', 'Favorites')}</p>
          <p className="mt-1 text-sm opacity-85">
            {plural(total, t('morceau', 'track'), t('morceaux', 'tracks'))}
          </p>
        </div>
        <button
          type="button"
          aria-label={
            favoritesPlaying
              ? t('Mettre en pause les Favoris', 'Pause Favorites')
              : t('Lire les Favoris', 'Play Favorites')
          }
          onClick={(e) => {
            // Le bouton est dans le lien de la carte : on lance (ou met en pause) sans naviguer.
            e.preventDefault()
            e.stopPropagation()
            void player.playOrToggle('favorites', loadFavorites)
          }}
          className="press ml-auto grid size-14 shrink-0 place-items-center rounded-full bg-white text-[var(--color-magenta-500)] shadow-xl transition-transform hover:scale-105"
        >
          {favoritesPlaying ? (
            <Pause className="size-6 fill-current" />
          ) : (
            <Play className="size-6 translate-x-0.5 fill-current" />
          )}
        </button>
      </Link>
    </section>
  )
}
