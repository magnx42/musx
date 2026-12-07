import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDown, GripVertical, ListMusic, MicVocal, TextQuote, X } from 'lucide-react'

import { CastButton } from '@/features/cast/CastButton'
import { TogetherButton } from '@/features/together/Together'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'

import { player } from '@/audio/controller'
import { useDebugMix } from '@/stores/debugMix'
import { currentTrack, usePlayer, type QueueItem } from '@/stores/player'
import { Cover, IconButton } from '@/ui/primitives'
import { mergeHandlers, useLongPress } from '@/ui/useLongPress'
import { TrackActions } from '@/features/library/TrackActions'
import type { Track } from '@/lib/types'

import { RepeatButton, SeekBar, ShuffleButton, TransportButtons, VolumeControl } from './Controls'
import { mainArtist } from '@/lib/format'
import { t } from '@/lib/i18n'

import { AmbientCover } from './AmbientCover'
import { setKaraoke } from '@/audio/karaoke'

import { KaraokePanel } from './KaraokePanel'
import { LyricsPanel } from './LyricsPanel'
import { RadioSection } from './RadioSection'
import { useNeighbors } from './useNeighbors'
import { SETTLE_MS, useSwipe } from './useSwipe'

const COVER_GAP_PX = 24

type Panel = 'cover' | 'queue' | 'lyrics' | 'karaoke'

export function FullscreenPlayer() {
  const open = usePlayer((s) => s.fullscreen)
  const setFullscreen = usePlayer((s) => s.setFullscreen)
  const track = usePlayer((s) => currentTrack(s))
  const [panel, setPanel] = useState<Panel>('cover')
  // Karaoké : actif tant que son onglet est ouvert (retour à l'original en le quittant ou en
  // fermant le lecteur, à la même position).
  useEffect(() => {
    setKaraoke(panel === 'karaoke')
  }, [panel])
  useEffect(
    () => () => {
      setKaraoke(false)
    },
    [],
  )
  const closeRef = useRef<HTMLButtonElement>(null)
  const longPress = useRef<number | undefined>(undefined)
  // Appui long / clic droit sur la pochette ou le titre : le menu du morceau, comme dans les listes.
  const [menu, setMenu] = useState<Track | null>(null)
  const trackPress = useLongPress(() => {
    if (track) setMenu(track)
  })
  // Pochette : glisser à gauche = suivant, à droite = précédent, vers le bas = fermer.
  const coverBox = useRef<HTMLDivElement>(null)
  const { previous, next } = useNeighbors()
  const coverSwipe = useSwipe({
    onLeft: () => void player.next(),
    onRight: () => void player.previous(true),
    onDown: () => {
      setFullscreen(false)
    },
    // Les pochettes voisines arrivent depuis le bord, collées à l'actuelle.
    slideWidth: () => (coverBox.current?.offsetWidth ?? 0) + COVER_GAP_PX,
    canLeft: next !== null,
    canRight: previous !== null,
  })
  const swiping = coverSwipe.offset.x !== 0
  // Balancement : chaque pochette s'incline selon sa distance au centre (celle qui part bascule,
  // celle qui arrive se redresse) ; la voisine s'éclaire en approchant.
  const [coverWidth, setCoverWidth] = useState(0)
  useEffect(() => {
    const box = coverBox.current
    if (!box) return
    const observer = new ResizeObserver(() => {
      setCoverWidth(box.offsetWidth)
    })
    observer.observe(box)
    return () => {
      observer.disconnect()
    }
  }, [open, panel])
  const slide = coverWidth + COVER_GAP_PX
  const motion = coverSwipe.dragging
    ? 'none'
    : `transform ${String(SETTLE_MS)}ms var(--ease-out-soft), opacity ${String(SETTLE_MS)}ms`
  const tilt = (distance: number, neighbor: boolean): CSSProperties => ({
    transform: `rotate(${String(Math.max(-14, Math.min(14, distance / 40)))}deg)`,
    opacity: neighbor && slide ? 0.55 + 0.45 * Math.max(0, 1 - Math.abs(distance) / slide) : 1,
    transition: motion,
  })

  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    // Le fond ne défile plus pendant que le lecteur est ouvert.
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [open, setFullscreen])

  // Montage différé : le panneau reste affiché le temps de redescendre (sheet-out, 280 ms).
  const [rendered, setRendered] = useState(open)
  if (open && !rendered) setRendered(true)
  const leaving = rendered && !open
  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => {
      setRendered(false)
    }, 280)
    return () => {
      window.clearTimeout(timer)
    }
  }, [leaving])

  if (!rendered || !track) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('Lecteur', 'Player')}
      className={`fixed inset-0 z-40 overflow-hidden ${leaving ? 'sheet-out' : 'sheet-in'}`}
    >
      <AmbientCover track={track} />

      <div className="relative mx-auto flex h-full max-w-6xl flex-col px-5 pt-[var(--edge-top)] pb-[max(var(--edge-bottom),1.25rem)] md:px-8">
        <header className="flex items-center justify-between">
          <IconButton
            label={t('Fermer le lecteur', 'Close player')}
            onClick={() => {
              setFullscreen(false)
            }}
          >
            <ChevronDown className="size-6" ref={undefined} />
          </IconButton>
          <button
            ref={closeRef}
            type="button"
            className="sr-only"
            onClick={() => {
              setFullscreen(false)
            }}
          >
            {t('Fermer', 'Close')}
          </button>
          {/* Appui long (0,8 s) : mode debug mix caché, utilisable sur téléphone. */}
          <p
            className="text-xs tracking-[0.2em] text-[var(--color-fg-muted)] uppercase select-none"
            onPointerDown={() => {
              longPress.current = window.setTimeout(() => {
                useDebugMix.getState().toggle()
              }, 800)
            }}
            onPointerUp={() => {
              window.clearTimeout(longPress.current)
            }}
            onPointerLeave={() => {
              window.clearTimeout(longPress.current)
            }}
          >
            {t('En lecture', 'Now playing')}
          </p>
          <div className="flex md:hidden">
            <CastButton />
            <TogetherButton />
            <IconButton
              label={t('Paroles', 'Lyrics')}
              active={panel === 'lyrics'}
              onClick={() => {
                setPanel(panel === 'lyrics' ? 'cover' : 'lyrics')
              }}
            >
              <TextQuote className="size-5" />
            </IconButton>
            <IconButton
              label={t('Karaoké', 'Karaoke')}
              active={panel === 'karaoke'}
              onClick={() => {
                setPanel(panel === 'karaoke' ? 'cover' : 'karaoke')
              }}
            >
              <MicVocal className="size-5" />
            </IconButton>
            <IconButton
              label={t('File d’attente', 'Queue')}
              active={panel === 'queue'}
              onClick={() => {
                setPanel(panel === 'queue' ? 'cover' : 'queue')
              }}
            >
              <ListMusic className="size-5" />
            </IconButton>
          </div>
          <div className="hidden w-11 md:block" />
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] gap-8 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:py-8">
          {/* Colonne principale : pochette (ou panneau sur mobile) + commandes */}
          <div className="flex min-h-0 min-w-0 flex-col justify-end gap-6 md:justify-center">
            <div className="flex min-h-0 flex-1 items-center justify-center md:flex-none">
              {panel === 'cover' || window.matchMedia('(min-width: 768px)').matches ? (
                <div
                  {...mergeHandlers(coverSwipe.bind, trackPress)}
                  // Les voisines ne débordent jamais (PC : colonne de la file juste à côté).
                  className="flex w-full justify-center overflow-hidden select-none [-webkit-touch-callout:none]"
                >
                  <div
                    ref={coverBox}
                    // Bornée aussi par la hauteur : sur une fenêtre basse, les commandes restent visibles.
                    className="relative w-full max-w-[min(100%,26rem,calc(100dvh-22rem))] md:max-w-[min(28rem,calc(100dvh-21rem))]"
                    style={{
                      transform: `translate(${String(coverSwipe.offset.x)}px, ${String(coverSwipe.offset.y)}px)`,
                      transition: coverSwipe.dragging
                        ? 'none'
                        : `transform ${String(SETTLE_MS)}ms var(--ease-out-soft)`,
                    }}
                  >
                    <Cover
                      src={track.cover_large_url ?? track.cover_url}
                      rounded="rounded-[2rem]"
                      className="pointer-events-none aspect-square w-full shadow-2xl shadow-black/60"
                      style={tilt(coverSwipe.offset.x, false)}
                    />
                    {/* Voisines invisibles au repos (préchargées) : une seule pochette visible hors glissé. */}
                    {previous && (
                      <Cover
                        src={previous.cover_large_url ?? previous.cover_url}
                        eager
                        rounded="rounded-[2rem]"
                        className={`pointer-events-none absolute top-0 aspect-square w-full shadow-2xl shadow-black/60 ${swiping ? '' : 'invisible'}`}
                        style={{
                          right: `calc(100% + ${String(COVER_GAP_PX)}px)`,
                          ...tilt(coverSwipe.offset.x - slide, true),
                        }}
                      />
                    )}
                    {next && (
                      <Cover
                        src={next.cover_large_url ?? next.cover_url}
                        eager
                        rounded="rounded-[2rem]"
                        className={`pointer-events-none absolute top-0 aspect-square w-full shadow-2xl shadow-black/60 ${swiping ? '' : 'invisible'}`}
                        style={{
                          left: `calc(100% + ${String(COVER_GAP_PX)}px)`,
                          ...tilt(coverSwipe.offset.x + slide, true),
                        }}
                      />
                    )}
                  </div>
                </div>
              ) : panel === 'queue' ? (
                <QueuePanel />
              ) : panel === 'karaoke' ? (
                <KaraokePanel />
              ) : (
                <LyricsPanel />
              )}
            </div>
            <div {...trackPress} className="select-none [-webkit-touch-callout:none]">
              <h2 className="truncate text-2xl font-semibold tracking-tight md:text-3xl">{track.title}</h2>
              <p className="truncate text-[var(--color-fg-muted)]">
                <Link
                  to={`/library/artist/${encodeURIComponent(mainArtist(track.artist))}`}
                  onClick={() => {
                    setFullscreen(false)
                  }}
                  className="underline-offset-4 hover:underline"
                >
                  {track.artist}
                </Link>
                {track.album ? ` · ${track.album}` : ''}
              </p>
            </div>
            <SeekBar />
            {/* Aléatoire à gauche, lecture au centre, répétition à droite (+ volume sur desktop). */}
            <div className="flex items-center justify-between">
              <ShuffleButton />
              <TransportButtons size="lg" />
              <div className="flex items-center">
                <RepeatButton />
                <div className="hidden md:block">
                  <VolumeControl />
                </div>
              </div>
            </div>
          </div>

          {/* Colonne secondaire (desktop) : file + paroles */}
          <div className="hidden min-h-0 min-w-0 flex-col md:flex">
            <div className="mb-3 flex gap-2">
              {(['queue', 'lyrics', 'karaoke'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setPanel(p)
                  }}
                  className={`h-10 rounded-full px-4 text-sm transition-colors ${
                    (panel === 'cover' ? 'queue' : panel) === p
                      ? 'bg-[var(--color-fg)] text-[var(--color-night-950)]'
                      : 'bg-white/8 text-[var(--color-fg-muted)] hover:bg-white/14'
                  }`}
                >
                  {p === 'queue'
                    ? t('À suivre', 'Up next')
                    : p === 'lyrics'
                      ? t('Paroles', 'Lyrics')
                      : t('Karaoké', 'Karaoke')}
                </button>
              ))}
            </div>
            <div className="glass min-h-0 flex-1 overflow-hidden rounded-[var(--radius-card)]">
              {panel === 'lyrics' ? <LyricsPanel /> : panel === 'karaoke' ? <KaraokePanel /> : <QueuePanel />}
            </div>
          </div>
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

function QueuePanel() {
  const queue = usePlayer((s) => s.queue)
  const index = usePlayer((s) => s.index)
  const move = usePlayer((s) => s.move)
  const removeAt = usePlayer((s) => s.removeAt)
  const clearUpcoming = usePlayer((s) => s.clearUpcoming)
  const [menu, setMenu] = useState<Track | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const upcoming = queue.slice(index + 1)

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const from = queue.findIndex((q) => q.uid === active.id)
    const to = queue.findIndex((q) => q.uid === over.id)
    if (from !== -1 && to !== -1) move(from, to)
  }

  return (
    <div className="flex size-full flex-col">
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <p className="text-sm text-[var(--color-fg-muted)]">
          {upcoming.length
            ? t(`${upcoming.length} à suivre`, `${upcoming.length} up next`)
            : t('Rien après ce morceau', 'Nothing after this track')}
        </p>
        {upcoming.length > 0 && (
          <button
            type="button"
            onClick={clearUpcoming}
            className="h-9 rounded-full px-3 text-sm text-[var(--color-fg-muted)] hover:bg-white/8"
          >
            {t('Vider', 'Clear')}
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={upcoming.map((q) => q.uid)} strategy={verticalListSortingStrategy}>
            <ul className="space-y-0.5">
              {upcoming.map((item, offset) => (
                <QueueRow
                  key={item.uid}
                  item={item}
                  onPlay={() => void player.playAt(index + 1 + offset)}
                  onRemove={() => {
                    removeAt(index + 1 + offset)
                  }}
                  onMenu={() => {
                    setMenu(item.track)
                  }}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
        <RadioSection sortable />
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

function QueueRow({
  item,
  onPlay,
  onRemove,
  onMenu,
}: {
  item: QueueItem
  onPlay: () => void
  onRemove: () => void
  onMenu: () => void
}) {
  // Clic droit (souris) / appui long (tactile) : même menu d'actions qu'ailleurs dans l'app.
  const longPress = useLongPress(onMenu)
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.uid })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 rounded-2xl p-1.5 hover:bg-white/6 ${isDragging ? 'relative z-10 bg-white/10' : ''}`}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={t(`Déplacer ${item.track.title}`, `Move ${item.track.title}`)}
        className="grid size-11 shrink-0 cursor-grab touch-none place-items-center rounded-xl text-[var(--color-fg-muted)]"
      >
        <GripVertical className="size-4" />
      </button>
      <button
        type="button"
        onClick={onPlay}
        {...longPress}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <Cover src={item.track.cover_small_url ?? item.track.cover_url} className="size-10" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{item.track.title}</span>
          <span className="block truncate text-xs text-[var(--color-fg-muted)]">{item.track.artist}</span>
        </span>
      </button>
      <IconButton
        label={t(`Retirer ${item.track.title} de la file`, `Remove ${item.track.title} from queue`)}
        onClick={onRemove}
      >
        <X className="size-4" />
      </IconButton>
    </li>
  )
}
