import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate, useParams } from 'react-router'

import { player } from '@/audio/controller'
import { playSongs } from '@/features/catalog/playSongs'
import { t } from '@/lib/i18n'
import { useMixes, useWrapped } from '@/lib/queries'
import type { Wrapped } from '@/lib/types'

import { defaultYear } from './season'
import { SlideView } from './slides'
import { personaFor, slidesFor, type SlideId } from './story'
import './wrapped.css'

/** Durée d'un écran avant de passer au suivant (le doigt posé met en pause). */
const SLIDE_MS = 8000
/** Écrans qui attendent un geste : l'ouverture (choisir avec ou sans musique) et la carte finale. */
const MANUAL: ReadonlySet<SlideId> = new Set(['intro', 'card'])
const HOLD_MS = 200

export function WrappedPage() {
  const params = useParams()
  const year = Number(params.year) || defaultYear()
  const wrapped = useWrapped(year)
  const navigate = useNavigate()
  const location = useLocation()

  const close = useCallback(() => {
    // Arrivé par un lien de l'app : on revient d'où l'on vient ; ouvert directement : l'accueil.
    if (location.key !== 'default') void navigate(-1)
    else void navigate('/')
  }, [location.key, navigate])

  return createPortal(
    <div
      className="wr-root fixed inset-0 z-[60] flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={t(`Rétro ${String(year)}`, `${String(year)} rewind`)}
    >
      {wrapped.data ? (
        <Story key={year} w={wrapped.data} onClose={close} />
      ) : (
        <div className="wr-stage wr-loading" data-scene="intro">
          <div className="wr-bg" aria-hidden="true" />
          <div className="relative flex h-full flex-col items-center justify-center gap-6 px-8 text-center">
            <div className="wr-vinyl wr-vinyl-sm wr-spin" aria-hidden="true" />
            <p className="text-sm text-white/70" role="status">
              {wrapped.isError
                ? t('Impossible de charger ta rétro pour l’instant.', 'Couldn’t load your rewind right now.')
                : t('On rembobine ton année…', 'Rewinding your year…')}
            </p>
            {wrapped.isError && (
              <button type="button" className="wr-button" onClick={close}>
                {t('Fermer', 'Close')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body,
  )
}

function Story({ w, onClose }: { w: Wrapped; onClose: () => void }) {
  const slides = useMemo(() => slidesFor(w), [w])
  const persona = useMemo(() => personaFor(w), [w])
  const mixes = useMixes()
  const [index, setIndex] = useState(0)
  const [leaving, setLeaving] = useState<number | null>(null)
  const [origin, setOrigin] = useState({ x: 50, y: 50 })
  const [paused, setPaused] = useState(false)
  /** Temps passé sur l'écran : en ref, la barre avance sans re-rendre la story à chaque image. */
  const elapsed = useRef(0)
  const fill = useRef<HTMLSpanElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const press = useRef<{ at: number; x: number; held: boolean; timer: number } | null>(null)
  const id = slides[index] ?? 'intro'
  const manual = MANUAL.has(id)

  const go = useCallback(
    (to: number, from?: { x: number; y: number }) => {
      if (to < 0 || to >= slides.length || to === index) return
      setLeaving(index)
      setIndex(to)
      elapsed.current = 0
      setOrigin(from ?? { x: 50, y: 50 })
    },
    [index, slides.length],
  )

  // L'écran précédent reste dessous le temps que le nouveau s'ouvre par-dessus.
  useEffect(() => {
    if (leaving === null) return
    const timer = window.setTimeout(() => {
      setLeaving(null)
    }, 750)
    return () => {
      window.clearTimeout(timer)
    }
  }, [leaving, index])

  // Avance automatique, suspendue tant que le doigt est posé (ou l'onglet caché).
  useEffect(() => {
    if (manual) return
    let last = performance.now()
    let frame = 0
    const step = (now: number) => {
      if (!paused && !document.hidden) elapsed.current += now - last
      last = now
      if (fill.current)
        fill.current.style.transform = `scaleX(${String(Math.min(1, elapsed.current / SLIDE_MS))})`
      if (elapsed.current >= SLIDE_MS) {
        go(index + 1)
        return
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [manual, paused, index, go])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') go(index + 1)
      else if (e.key === 'ArrowLeft') go(index - 1)
      else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault()
        setPaused((p) => !p)
      } else return
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
    }
  }, [go, index, onClose])

  // Pas de défilement de la page derrière la story.
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [])

  const startMusic = useCallback(() => {
    const top = mixes.data?.find((m) => m.id === 'year-top')
    if (top) void playSongs(top.tracks, 'mix:year-top', false)
    else if (w.top_tracks.length)
      void player.playTracks(
        w.top_tracks.map((s) => s.track),
        0,
        'wrapped',
      )
  }, [mixes.data, w.top_tracks])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('button, a')) return
    const timer = window.setTimeout(() => {
      if (press.current) press.current.held = true
      setPaused(true)
    }, HOLD_MS)
    press.current = { at: e.timeStamp, x: e.clientX, held: false, timer }
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const current = press.current
    press.current = null
    if (!current) return
    window.clearTimeout(current.timer)
    if (current.held) {
      setPaused(false)
      return
    }
    const rect = stage.current?.getBoundingClientRect()
    if (!rect) return
    const from = {
      x: ((e.clientX - rect.left) / rect.width) * 100,
      y: ((e.clientY - rect.top) / rect.height) * 100,
    }
    if (e.clientX - rect.left < rect.width * 0.3) go(index - 1, from)
    else if (!MANUAL.has(id)) go(index + 1, from)
  }

  const onPointerCancel = () => {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
    setPaused(false)
  }

  return (
    <>
      <div className="wr-backdrop" data-scene={id} aria-hidden="true" />
      <button
        type="button"
        aria-label={t('Écran précédent', 'Previous screen')}
        disabled={index === 0}
        onClick={() => {
          go(index - 1)
        }}
        className="wr-side hidden md:flex"
      >
        <ChevronLeft className="size-6" />
      </button>
      <div
        ref={stage}
        className="wr-stage"
        data-paused={paused || undefined}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onContextMenu={(e) => {
          e.preventDefault()
        }}
      >
        {leaving !== null && slides[leaving] && (
          <Frame key={`out-${String(leaving)}`} id={slides[leaving]} w={w} under>
            <SlideView
              id={slides[leaving]}
              w={w}
              persona={persona}
              onStart={() => undefined}
              onReplay={() => undefined}
              onPlayAll={() => undefined}
            />
          </Frame>
        )}
        <Frame key={`in-${String(index)}`} id={id} w={w} origin={origin} entering={leaving !== null}>
          <SlideView
            id={id}
            w={w}
            persona={persona}
            onStart={(withMusic) => {
              if (withMusic) startMusic()
              go(1)
            }}
            onReplay={() => {
              go(1)
            }}
            onPlayAll={startMusic}
          />
        </Frame>

        <div className="wr-chrome">
          <div className="flex gap-1" aria-hidden="true">
            {slides.map((slide, i) => (
              <span key={slide} className="wr-segment">
                <span
                  ref={i === index ? fill : undefined}
                  className="wr-segment-fill"
                  style={{ transform: `scaleX(${i < index ? '1' : '0'})` }}
                />
              </span>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs font-medium tracking-[0.18em] text-white/80 uppercase">
              {t(`Rétro ${String(w.year)}`, `${String(w.year)} rewind`)}
            </span>
            <button type="button" aria-label={t('Fermer', 'Close')} onClick={onClose} className="wr-close">
              <X className="size-5" />
            </button>
          </div>
        </div>
        <p className="sr-only" aria-live="polite">
          {t(
            `Écran ${String(index + 1)} sur ${String(slides.length)}`,
            `Screen ${String(index + 1)} of ${String(slides.length)}`,
          )}
        </p>
      </div>
      <button
        type="button"
        aria-label={t('Écran suivant', 'Next screen')}
        disabled={index >= slides.length - 1 || id === 'intro'}
        onClick={() => {
          go(index + 1)
        }}
        className="wr-side hidden md:flex"
      >
        <ChevronRight className="size-6" />
      </button>
    </>
  )
}

function Frame({
  id,
  w,
  children,
  origin,
  entering = false,
  under = false,
}: {
  id: SlideId
  w: Wrapped
  children: ReactNode
  origin?: { x: number; y: number }
  entering?: boolean
  under?: boolean
}) {
  const photo = id === 'artist' ? w.top_artists[0]?.photo_url : null
  const cover =
    id === 'track' ? (w.top_tracks[0]?.track.cover_large_url ?? w.top_tracks[0]?.track.cover_url) : null
  const image = photo ?? cover ?? null
  return (
    <section
      className={`wr-slide ${entering ? 'wr-slide-in' : ''} ${under ? 'wr-slide-under' : ''}`}
      data-scene={id}
      aria-hidden={under || undefined}
      inert={under || undefined}
      style={{
        ['--ox' as string]: `${String(origin?.x ?? 50)}%`,
        ['--oy' as string]: `${String(origin?.y ?? 50)}%`,
      }}
    >
      <div className="wr-bg" aria-hidden="true">
        {image && <img src={image} alt="" className="wr-bg-image" />}
      </div>
      <div className="wr-grain" aria-hidden="true" />
      <div className="wr-content">{children}</div>
    </section>
  )
}
