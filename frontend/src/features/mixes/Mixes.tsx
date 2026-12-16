import {
  CircleDashed,
  CloudRain,
  Crown,
  Disc3,
  Flame,
  History,
  Leaf,
  Moon,
  PackagePlus,
  Play,
  Radio,
  RefreshCcw,
  Repeat,
  Shuffle,
  Sparkles,
  Star,
  Sun,
  Sunrise,
  Waves,
} from 'lucide-react'
import { useState, type ComponentType } from 'react'
import { Link, useParams } from 'react-router'

import { type RemoteTarget } from '@/audio/remote'
import { playSongs } from '@/features/catalog/playSongs'
import { SongRow } from '@/features/catalog/SongRow'
import { TrackListSkeleton } from '@/features/library/TrackList'
import { RemoteActions } from '@/features/search/RemoteActions'
import { plural } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useMixes } from '@/lib/queries'
import type { Mix } from '@/lib/types'
import { EmptyState, GhostButton, Mosaic, PrimaryButton } from '@/ui/primitives'

/** Couleur et icône par famille de mix : on les reconnaît d'un coup d'œil. */
const STYLE: Record<Mix['kind'], { icon: ComponentType<{ className?: string }>; tint: string }> = {
  weekly: { icon: Sparkles, tint: 'from-[oklch(0.62_0.24_335)]' },
  daily: { icon: Disc3, tint: 'from-[oklch(0.55_0.2_290)]' },
  classics: { icon: Star, tint: 'from-[oklch(0.7_0.15_75)]' },
  rediscover: { icon: RefreshCcw, tint: 'from-[oklch(0.62_0.14_200)]' },
  energy: { icon: Flame, tint: 'from-[oklch(0.65_0.22_30)]' },
  chill: { icon: Leaf, tint: 'from-[oklch(0.62_0.13_160)]' },
  harmonic: { icon: Waves, tint: 'from-[oklch(0.6_0.18_250)]' },
  on_repeat: { icon: Repeat, tint: 'from-[oklch(0.64_0.23_350)]' },
  year_top: { icon: Crown, tint: 'from-[oklch(0.72_0.16_85)]' },
  melancholy: { icon: CloudRain, tint: 'from-[oklch(0.5_0.12_260)]' },
  sunny: { icon: Sun, tint: 'from-[oklch(0.74_0.17_65)]' },
  night: { icon: Moon, tint: 'from-[oklch(0.42_0.16_285)]' },
  morning: { icon: Sunrise, tint: 'from-[oklch(0.72_0.13_40)]' },
  decade: { icon: Radio, tint: 'from-[oklch(0.62_0.16_180)]' },
  fresh: { icon: PackagePlus, tint: 'from-[oklch(0.66_0.17_145)]' },
  unplayed: { icon: CircleDashed, tint: 'from-[oklch(0.58_0.15_220)]' },
  throwback: { icon: History, tint: 'from-[oklch(0.6_0.13_20)]' },
}

function MixCover({ mix, className }: { mix: Mix; className: string }) {
  const { icon: Icon, tint } = STYLE[mix.kind]
  return (
    <span className={`relative block overflow-hidden rounded-[1.25rem] ${className}`}>
      <Mosaic urls={mix.cover_urls} className="size-full" />
      {/* Voile de couleur + nom : une pochette de mix, pas une mosaïque anonyme. */}
      <span
        className={`absolute inset-0 bg-gradient-to-t ${tint} via-transparent to-transparent opacity-90`}
      />
      <span className="absolute inset-x-3 bottom-3 flex items-end gap-2 text-left">
        <Icon className="size-5 shrink-0 text-white drop-shadow" />
        <span className="display line-clamp-2 text-lg leading-tight text-white drop-shadow md:text-xl">
          {mix.title}
        </span>
      </span>
    </span>
  )
}

/** Accueil : « Tes mix ». */
export function MixesShelf() {
  const mixes = useMixes()
  if (!mixes.data?.length) return null
  return (
    <section aria-label={t('Tes mix', 'Your mixes')} className="rise-in">
      <h2 className="display mb-4 text-[1.75rem] md:text-4xl">{t('Tes mix', 'Your mixes')}</h2>
      <ul className="-mx-3 flex snap-x gap-4 overflow-x-auto px-3 pb-2 [scrollbar-width:none] md:-mx-4 md:px-4 [&::-webkit-scrollbar]:hidden">
        {mixes.data.map((mix, i) => (
          <li
            key={mix.id}
            className="rise-in w-40 shrink-0 snap-start md:w-48"
            style={{ ['--i' as string]: i }}
          >
            <Link to={`/mix/${mix.id}`} className="press focus-card group block">
              <MixCover
                mix={mix}
                className="focus-target aspect-square w-full shadow-xl shadow-black/40 transition-transform duration-300 group-hover:-translate-y-1"
              />
              <span className="mt-2 line-clamp-2 block text-sm text-[var(--color-fg-muted)]">
                {mix.subtitle}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Bibliothèque, onglet Playlists : toutes les playlists automatiques, en grille. */
export function AutoPlaylistsGrid() {
  const mixes = useMixes()
  if (!mixes.data?.length) return null
  return (
    <section aria-labelledby="auto-playlists" className="space-y-4 pt-6">
      <div>
        <h2 id="auto-playlists" className="text-xl font-semibold tracking-tight">
          {t('Playlists automatiques', 'Automatic playlists')}
        </h2>
        <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
          {t(
            'Faites à partir de tes écoutes, mises à jour toutes seules.',
            'Built from your listening, updated on their own.',
          )}
        </p>
      </div>
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {mixes.data.map((mix, i) => (
          <li key={mix.id} className="rise-in" style={{ ['--i' as string]: Math.min(i, 12) }}>
            <Link to={`/mix/${mix.id}`} className="press focus-card group block">
              <MixCover
                mix={mix}
                className="focus-target aspect-square w-full shadow-xl shadow-black/40 transition-transform duration-300 group-hover:-translate-y-1"
              />
              <span className="mt-2 line-clamp-2 block text-sm text-[var(--color-fg-muted)]">
                {mix.subtitle}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function MixPage() {
  const { id = '' } = useParams()
  const mixes = useMixes()
  const [menu, setMenu] = useState<RemoteTarget | null>(null)
  if (mixes.isPending) return <TrackListSkeleton />
  const mix = mixes.data?.find((m) => m.id === id)
  if (!mix)
    return (
      <EmptyState
        title={t('Mix introuvable', 'Mix not found')}
        body={t('Les mix se renouvellent : retourne à l’accueil.', 'Mixes get refreshed: head back home.')}
      />
    )
  const context = `mix:${mix.id}`
  const ready = mix.tracks.filter((song) => song.track).length

  return (
    <section className="space-y-8">
      <header className="flex flex-col items-center gap-6 pt-4 text-center sm:flex-row sm:items-end sm:text-left">
        <MixCover mix={mix} className="cover-in size-52 shrink-0 shadow-2xl shadow-black/50 md:size-60" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-[0.2em] text-[var(--color-pink-300)] uppercase">Mix</p>
          <h1 className="display mt-1 text-4xl break-words md:text-6xl">{mix.title}</h1>
          <p className="mt-2 text-sm text-[var(--color-fg-muted)]">{mix.subtitle}</p>
          <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
            {plural(mix.tracks.length, t('titre', 'track'), t('titres', 'tracks'))}
            {ready < mix.tracks.length ? t(` · ${String(ready)} prêts`, ` · ${String(ready)} ready`) : ''}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2 sm:justify-start">
            <PrimaryButton onClick={() => void playSongs(mix.tracks, context, false)}>
              <Play aria-hidden="true" className="size-4 fill-current" />
              {t('Lire', 'Play')}
            </PrimaryButton>
            <GhostButton onClick={() => void playSongs(mix.tracks, context, true)}>
              <Shuffle aria-hidden="true" className="size-4" />
              {t('Aléatoire', 'Shuffle')}
            </GhostButton>
          </div>
        </div>
      </header>
      <ol aria-label={t('Titres', 'Tracks')} className="space-y-0.5">
        {mix.tracks.map((song, i) => (
          <SongRow key={song.youtube_id} song={song} index={i + 1} onMenu={setMenu} />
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
