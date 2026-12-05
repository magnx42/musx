import { Pause, Play } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router'

import { t } from '@/lib/i18n'
import { Cover } from '@/ui/primitives'
import { useSourceState, useTrackState } from '@/features/player/usePlayState'
import { useLongPress } from '@/ui/useLongPress'

export interface CoverflowItem {
  key: string
  title: string
  subtitle: string
  cover: string | null
  /** Page à ouvrir (playlist) ; sans lien, toucher la pochette lance la lecture (morceau). */
  to?: string
  onPlay: () => void
  /** Appui long / clic droit : menu d'actions (morceau ou playlist). */
  onMenu?: () => void
  /** Ce que lance l'élément : son bouton devient pause quand c'est lui qui joue. */
  source: { kind: 'track'; id: number } | { kind: 'context'; key: string }
}

/**
 * Coverflow 3D (signature n° 1) : défilement horizontal natif (inertie, accrochage), chaque
 * pochette inclinée selon sa distance au centre (--d calculée à chaque image de défilement,
 * transform uniquement). Réduction des mouvements : défilement plat (voir styles.css).
 */
export function Coverflow({ items }: { items: CoverflowItem[] }) {
  const track = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const el = track.current
    if (!el) return
    let frame = 0
    const update = () => {
      frame = 0
      const center = el.scrollLeft + el.clientWidth / 2
      for (const child of Array.from(el.children) as HTMLElement[]) {
        const mid = child.offsetLeft + child.offsetWidth / 2
        const d = Math.max(-1.6, Math.min(1.6, (mid - center) / child.offsetWidth))
        child.style.setProperty('--d', d.toFixed(3))
        child.style.zIndex = String(100 - Math.round(Math.abs(d) * 10))
      }
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    el.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      el.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [items.length])

  return (
    <ul
      ref={track}
      aria-label={t('Tes plus écoutés et tes playlists', 'Your most played and your playlists')}
      className="-mx-3 flex snap-x snap-mandatory gap-2 overflow-x-auto px-[calc(50%-5.5rem)] py-6 [scrollbar-width:none] md:-mx-4 md:px-[calc(50%-7.5rem)] [&::-webkit-scrollbar]:hidden"
    >
      {items.map((item) => (
        <CoverflowCard key={item.key} item={item} />
      ))}
    </ul>
  )
}

function CoverflowCard({ item }: { item: CoverflowItem }) {
  const longPress = useLongPress(item.onMenu)
  const track = useTrackState(item.source.kind === 'track' ? item.source.id : -1)
  const context = useSourceState(item.source.kind === 'context' ? item.source.key : '\u0000')
  const playing = track.playing || context.playing
  const cover = (
    <Cover
      src={item.cover}
      rounded="rounded-[1.5rem]"
      className="focus-target aspect-square w-full shadow-[0_24px_50px_-18px_oklch(0_0_0/0.75)]"
    />
  )
  return (
    <li className="coverflow-item group relative w-44 shrink-0 snap-center md:w-60">
      <div className="relative">
        {item.to ? (
          <Link to={item.to} {...longPress} className="focus-card block" aria-label={item.title}>
            {cover}
          </Link>
        ) : (
          <button
            type="button"
            {...longPress}
            onClick={item.onPlay}
            className="focus-card block w-full"
            aria-label={t(`Lire ${item.title}`, `Play ${item.title}`)}
          >
            {cover}
          </button>
        )}
        {/* Bouton lecture : sur la pochette centrée (mobile), au survol (PC). */}
        <button
          type="button"
          onClick={item.onPlay}
          aria-label={
            playing
              ? t(`Mettre en pause ${item.title}`, `Pause ${item.title}`)
              : t(`Lire ${item.title}`, `Play ${item.title}`)
          }
          className={`coverflow-play press absolute right-3 bottom-3 grid size-12 place-items-center rounded-full bg-[var(--color-accent)] text-white shadow-lg ${
            playing ? 'is-playing' : ''
          }`}
        >
          {playing ? (
            <Pause className="size-5 fill-current" />
          ) : (
            <Play className="size-5 translate-x-px fill-current" />
          )}
        </button>
      </div>
      {/* Reflet au sol, comme une pochette posée sur du verre. */}
      <Cover
        src={item.cover}
        rounded="rounded-[1.5rem]"
        className="pointer-events-none mt-1 aspect-[1/0.3] w-full -scale-y-100 opacity-20 [mask-image:linear-gradient(to_top,black,transparent)]"
      />
      <p className="-mt-8 truncate px-1 text-center font-medium">{item.title}</p>
      <p className="truncate px-1 text-center text-xs text-[var(--color-fg-muted)]">{item.subtitle}</p>
    </li>
  )
}
