import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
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
import { Check, CloudOff, GripVertical, ListStart, Loader2, Radio, Trash2, X } from 'lucide-react'
import { useState } from 'react'

import { RADIO_AHEAD } from '@/audio/radio'
import { formatDuration } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useRadio, type RadioEntry } from '@/stores/radio'
import { Cover, Dialog } from '@/ui/primitives'
import { useLongPress } from '@/ui/useLongPress'

/**
 * Section « Radio » sous la file réelle : toutes les suggestions, avec leur état. Seules les
 * RADIO_AHEAD premières se téléchargent ; toucher = jouer dès que prêt ; glisser = réordonner
 * (une suggestion remontée entre dans la fenêtre de téléchargement) ; × = retirer.
 */
export function RadioSection({ sortable }: { sortable: boolean }) {
  const entries = useRadio((s) => s.entries)
  const context = useRadio((s) => s.context)
  const offline = useRadio((s) => s.offline)
  // Suite d'une playlist terminée (D-052) : graines prises dans la playlist.
  const continuation = useRadio((s) => s.seeds.length > 0)
  const move = useRadio((s) => s.move)
  const [menu, setMenu] = useState<RadioEntry | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  if (!context) return null

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const from = entries.findIndex((e) => e.key === active.id)
    const to = entries.findIndex((e) => e.key === over.id)
    if (from !== -1 && to !== -1) move(from, to)
  }

  const rows = (
    <ul className="space-y-0.5">
      {entries.map((entry, i) => (
        <RadioRow
          key={entry.key}
          entry={entry}
          inWindow={i < RADIO_AHEAD}
          sortable={sortable}
          onMenu={() => {
            setMenu(entry)
          }}
        />
      ))}
    </ul>
  )

  return (
    <section aria-label="Radio" className="mt-4">
      <div className="flex items-center gap-2 px-2 pb-2">
        <Radio aria-hidden="true" className="size-4 text-[var(--color-pink-300)]" />
        <p className="text-sm font-medium">
          {continuation ? t('Ensuite, dans le même style', 'Up next, in the same style') : 'Radio'}
        </p>
        <p className="text-xs text-[var(--color-fg-muted)]">
          {entries.length
            ? t(
                `${String(entries.length)} suggestions · les ${String(RADIO_AHEAD)} prochaines se préparent`,
                `${String(entries.length)} suggestions · the next ${String(RADIO_AHEAD)} are getting ready`,
              )
            : t('Recherche de suggestions…', 'Looking for suggestions…')}
        </p>
      </div>
      {offline && (
        <p className="mx-2 mb-2 flex items-center gap-2 rounded-xl bg-white/6 px-3 py-2 text-xs text-[var(--color-fg-muted)]">
          <CloudOff aria-hidden="true" className="size-4" />
          {t(
            'YouTube injoignable : ta bibliothèque prend le relais, la radio reprendra seule.',
            'YouTube unreachable: your library takes over, the radio will resume on its own.',
          )}
        </p>
      )}
      {sortable ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={entries.map((e) => e.key)} strategy={verticalListSortingStrategy}>
            {rows}
          </SortableContext>
        </DndContext>
      ) : (
        rows
      )}
      <RadioMenu
        entry={menu}
        onClose={() => {
          setMenu(null)
        }}
      />
    </section>
  )
}

function RadioRow({
  entry,
  inWindow,
  sortable,
  onMenu,
}: {
  entry: RadioEntry
  inWindow: boolean
  sortable: boolean
  onMenu: () => void
}) {
  const update = useRadio((s) => s.update)
  const remove = useRadio((s) => s.remove)
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: entry.key, disabled: !sortable })
  const longPress = useLongPress(onMenu)
  const s = entry.suggestion
  const artists = s.artists.join(', ')

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 rounded-2xl p-1.5 hover:bg-white/6 ${isDragging ? 'relative z-10 bg-white/10' : ''}`}
    >
      {sortable && (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={t(`Déplacer ${s.title}`, `Move ${s.title}`)}
          className="grid size-11 shrink-0 cursor-grab touch-none place-items-center rounded-xl text-[var(--color-fg-muted)]"
        >
          <GripVertical className="size-4" />
        </button>
      )}
      <button
        type="button"
        {...longPress}
        onClick={() => {
          update(entry.key, { playNow: true })
        }}
        aria-label={t(`Lire ${s.title}`, `Play ${s.title}`)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left"
      >
        <Cover
          src={entry.track?.cover_small_url ?? entry.track?.cover_url ?? s.thumbnail}
          className="size-10"
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{s.title}</span>
          <span className="block truncate text-xs text-[var(--color-fg-muted)]">{artists}</span>
        </span>
        <Status entry={entry} inWindow={inWindow} />
      </button>
      <button
        type="button"
        onClick={() => {
          remove(entry.key)
        }}
        aria-label={t(`Retirer ${s.title} de la radio`, `Remove ${s.title} from radio`)}
        className="grid size-11 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-white/10 hover:text-[var(--color-fg)]"
      >
        <X className="size-4" />
      </button>
    </li>
  )
}

/** État lisible d'une suggestion (et durée quand rien n'est en cours). */
function Status({ entry, inWindow }: { entry: RadioEntry; inWindow: boolean }) {
  const chip = 'shrink-0 font-mono text-[11px] tabular-nums'
  if (entry.playNow && entry.status !== 'error') {
    return (
      <span className={`${chip} flex items-center gap-1 text-[var(--color-pink-300)]`}>
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
        {t('Préparation…', 'Preparing…')}
      </span>
    )
  }
  switch (entry.status) {
    case 'downloading':
      return (
        <span className={`${chip} text-[var(--color-fg-muted)]`}>
          ⬇{' '}
          {t(`${String(Math.round(entry.progress * 100))} %`, `${String(Math.round(entry.progress * 100))}%`)}
        </span>
      )
    case 'downloaded':
      return <span className={`${chip} text-[var(--color-fg-muted)]`}>{t('Analyse…', 'Analyzing…')}</span>
    case 'ready':
      return (
        <span className={`${chip} flex items-center gap-1 text-emerald-300`}>
          <Check aria-hidden="true" className="size-3.5" />
          {t('Prêt', 'Ready')}
        </span>
      )
    case 'error':
      return <span className={`${chip} text-[var(--color-danger)]`}>{t('Indisponible', 'Unavailable')}</span>
    case 'idle':
      return (
        <span className={`${chip} text-[var(--color-fg-muted)]`}>
          {inWindow ? t('En attente', 'Waiting') : formatDuration(entry.suggestion.duration_s)}
        </span>
      )
  }
}

function RadioMenu({ entry, onClose }: { entry: RadioEntry | null; onClose: () => void }) {
  const toTop = useRadio((s) => s.toTop)
  const remove = useRadio((s) => s.remove)
  const [shown, setShown] = useState(entry)
  if (entry && entry !== shown) setShown(entry)
  const current = entry ?? shown
  return (
    <Dialog open={entry !== null} onClose={onClose} title={current?.suggestion.title ?? ''}>
      {current && (
        <div className="stagger space-y-1">
          <button
            type="button"
            onClick={() => {
              toTop(current.key)
              onClose()
            }}
            className="press flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left hover:bg-white/8"
          >
            <span aria-hidden="true" className="grid size-9 place-items-center rounded-xl bg-white/5">
              <ListStart className="size-5" />
            </span>
            {t('Lire ensuite', 'Play next')}
          </button>
          <button
            type="button"
            onClick={() => {
              remove(current.key)
              onClose()
            }}
            className="press flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left text-[var(--color-danger)] hover:bg-white/8"
          >
            <span aria-hidden="true" className="grid size-9 place-items-center rounded-xl bg-white/5">
              <Trash2 className="size-5" />
            </span>
            {t('Retirer de la radio', 'Remove from radio')}
          </button>
        </div>
      )}
    </Dialog>
  )
}
