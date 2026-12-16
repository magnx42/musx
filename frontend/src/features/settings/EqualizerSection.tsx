import { RotateCcw } from 'lucide-react'
import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

import {
  EQ_BANDS,
  EQ_MAX_DB,
  EQ_MIN_DB,
  EQ_PEAKING_Q,
  EQ_PRESETS,
  isFlat,
  matchPreset,
  responseFrequencies,
  type EqGains,
} from '@/audio/equalizer'
import { t } from '@/lib/i18n'
import { useEqualizer } from '@/stores/equalizer'
import { GhostButton } from '@/ui/primitives'

const WIDTH = 1000
const HEIGHT = 240
/** Marge haute et basse : le curseur à ±12 dB ne sort pas du cadre. */
const PAD = 22
const LOG_MIN = Math.log10(20)
const LOG_MAX = Math.log10(20000)
const FREQUENCIES = responseFrequencies(120)

/** Position horizontale (0-1) d'une fréquence, échelle logarithmique 20 Hz – 20 kHz. */
function xOf(frequency: number): number {
  return (Math.log10(frequency) - LOG_MIN) / (LOG_MAX - LOG_MIN)
}

function yOf(db: number): number {
  const half = HEIGHT / 2 - PAD
  return HEIGHT / 2 - (Math.max(-15, Math.min(15, db)) / EQ_MAX_DB) * half
}

function formatDb(db: number): string {
  return db > 0 ? `+${String(db)} dB` : db < 0 ? `−${String(-db)} dB` : '0 dB'
}

/**
 * Courbe de réponse réelle : les mêmes filtres que le moteur, calculés par le navigateur sur un
 * contexte hors ligne (aucun son). Repli : rien, si Web Audio est absent.
 */
let offline: { filters: BiquadFilterNode[] } | null | undefined
function responseFilters(): BiquadFilterNode[] | null {
  if (offline === undefined) {
    try {
      const context = new OfflineAudioContext(1, 128, 44100)
      offline = {
        filters: EQ_BANDS.map((band) => {
          const filter = context.createBiquadFilter()
          filter.type = band.type
          filter.frequency.value = band.frequency
          if (band.type === 'peaking') filter.Q.value = EQ_PEAKING_Q
          return filter
        }),
      }
    } catch {
      offline = null
    }
  }
  return offline?.filters ?? null
}

function responseDb(gains: EqGains): Float32Array | null {
  const filters = responseFilters()
  if (!filters) return null
  const total = new Float32Array(FREQUENCIES.length)
  const magnitude = new Float32Array(FREQUENCIES.length)
  const phase = new Float32Array(FREQUENCIES.length)
  filters.forEach((filter, i) => {
    filter.gain.value = gains[i] ?? 0
    filter.getFrequencyResponse(FREQUENCIES, magnitude, phase)
    for (let k = 0; k < total.length; k++) total[k] = (total[k] ?? 0) + 20 * Math.log10(magnitude[k] ?? 1)
  })
  return total
}

function curvePath(db: Float32Array | null, gains: EqGains): string {
  if (db) {
    return Array.from(FREQUENCIES, (f, i) => {
      const x = (xOf(f) * WIDTH).toFixed(1)
      const y = yOf(db[i] ?? 0).toFixed(1)
      return `${i === 0 ? 'M' : 'L'}${x},${y}`
    }).join(' ')
  }
  // Sans Web Audio : on relie les bandes.
  return EQ_BANDS.map((band, i) => {
    const x = (xOf(band.frequency) * WIDTH).toFixed(1)
    return `${i === 0 ? 'M' : 'L'}${x},${yOf(gains[i] ?? 0).toFixed(1)}`
  }).join(' ')
}

function BandSlider({ band, index, gain }: { band: (typeof EQ_BANDS)[number]; index: number; gain: number }) {
  const setGain = useEqualizer((s) => s.setGain)
  const ref = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)

  const fromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return
    const scale = rect.height / HEIGHT
    const ratio = (e.clientY - rect.top - PAD * scale) / (rect.height - 2 * PAD * scale)
    setGain(index, EQ_MAX_DB - ratio * (EQ_MAX_DB - EQ_MIN_DB))
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 3, PageDown: -3 }[e.key]
    if (step !== undefined) setGain(index, gain + step)
    else if (e.key === 'Home') setGain(index, EQ_MIN_DB)
    else if (e.key === 'End') setGain(index, EQ_MAX_DB)
    else if (e.key === '0' || e.key === 'Delete') setGain(index, 0)
    else return
    e.preventDefault()
  }

  const top = `${((yOf(gain) / HEIGHT) * 100).toFixed(2)}%`
  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label={`${band.label()} (${band.short})`}
      aria-orientation="vertical"
      aria-valuemin={EQ_MIN_DB}
      aria-valuemax={EQ_MAX_DB}
      aria-valuenow={gain}
      aria-valuetext={formatDb(gain)}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        setDragging(true)
        fromPointer(e)
      }}
      onPointerMove={(e) => {
        if (dragging) fromPointer(e)
      }}
      onPointerUp={() => {
        setDragging(false)
      }}
      onPointerCancel={() => {
        setDragging(false)
      }}
      onDoubleClick={() => {
        setGain(index, 0)
      }}
      className="eq-band group absolute inset-y-0 w-12 -translate-x-1/2 cursor-ns-resize touch-none outline-none"
      style={{ left: `${(xOf(band.frequency) * 100).toFixed(2)}%` }}
    >
      <span aria-hidden="true" className="absolute inset-y-[9%] left-1/2 w-px -translate-x-1/2 bg-white/10" />
      <span
        aria-hidden="true"
        data-active={dragging || undefined}
        className="eq-thumb absolute left-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--color-fg)]"
        style={{ top }}
      />
      <span
        aria-hidden="true"
        className={`absolute left-1/2 -translate-x-1/2 -translate-y-[170%] rounded-full bg-black/50 px-2 py-0.5 font-mono text-[11px] whitespace-nowrap tabular-nums transition-opacity duration-150 ${
          dragging ? 'opacity-100' : 'opacity-0 group-focus-visible:opacity-100'
        }`}
        style={{ top }}
      >
        {formatDb(gain)}
      </span>
    </div>
  )
}

/** Réglages : égaliseur 5 bandes, préréglages et retour au son d'origine. */
export function EqualizerSection() {
  const gains = useEqualizer((s) => s.gains)
  const applyPreset = useEqualizer((s) => s.applyPreset)
  const reset = useEqualizer((s) => s.reset)
  const preset = matchPreset(gains)
  const gradient = useId()
  const db = useMemo(() => responseDb(gains), [gains])
  const path = curvePath(db, gains)
  const area = `${path} L${WIDTH},${HEIGHT / 2} L0,${HEIGHT / 2} Z`

  return (
    <section aria-labelledby="eq-title" className="glass space-y-4 rounded-[var(--radius-card)] p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="eq-title" className="text-lg font-semibold">
            {t('Égaliseur', 'Equalizer')}
          </h2>
          <p className="mt-0.5 text-sm text-[var(--color-fg-muted)]">
            {t(
              'Propre à cet appareil : ta voiture n’a pas à sonner comme ton casque.',
              'Saved on this device only: your car doesn’t have to sound like your headphones.',
            )}
          </p>
        </div>
        <GhostButton disabled={isFlat(gains)} onClick={reset}>
          <RotateCcw aria-hidden="true" className="size-4" />
          {t('Remettre par défaut', 'Reset to default')}
        </GhostButton>
      </div>

      <div role="group" aria-label={t('Préréglages', 'Presets')} className="flex flex-wrap gap-2">
        {EQ_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={preset?.id === p.id}
            onClick={() => {
              applyPreset(p.id)
            }}
            className="h-11 shrink-0 rounded-full border px-4 text-sm transition-[background-color,border-color,color] duration-150 aria-pressed:border-[var(--color-accent)] aria-pressed:bg-[var(--color-accent)] aria-pressed:text-[var(--color-accent-fg)] border-[var(--color-line)] hover:bg-white/8"
          >
            {p.name()}
          </button>
        ))}
        {!preset && (
          <span className="flex h-11 shrink-0 items-center rounded-full border border-dashed border-[var(--color-accent)] px-4 text-sm">
            {t('Personnalisé', 'Custom')}
          </span>
        )}
      </div>
      <p aria-live="polite" className="min-h-5 text-sm text-[var(--color-fg-muted)]">
        {preset
          ? preset.description()
          : t(
              'Glisse les points pour sculpter le son. Double-clic sur un point : 0 dB.',
              'Drag the dots to shape the sound. Double-click a dot: 0 dB.',
            )}
      </p>

      <div className="eq-panel relative overflow-hidden rounded-2xl border border-[var(--color-line)] bg-black/25">
        <div className="relative aspect-[1000/240] min-h-44 w-full">
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full"
          >
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.45" />
                <stop offset="50%" stopColor="var(--color-accent)" stopOpacity="0.05" />
                <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.35" />
              </linearGradient>
            </defs>
            {[-12, -6, 6, 12].map((g) => (
              <line
                key={g}
                x1="0"
                x2={WIDTH}
                y1={yOf(g)}
                y2={yOf(g)}
                stroke="white"
                strokeOpacity="0.06"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <line
              x1="0"
              x2={WIDTH}
              y1={HEIGHT / 2}
              y2={HEIGHT / 2}
              stroke="white"
              strokeOpacity="0.25"
              strokeDasharray="4 6"
              vectorEffect="non-scaling-stroke"
            />
            <path d={area} fill={`url(#${gradient})`} />
            <path
              d={path}
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth="3"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className="eq-curve"
            />
          </svg>
          <span aria-hidden="true" className="absolute top-1.5 left-2 font-mono text-[10px] text-white/40">
            +12
          </span>
          <span aria-hidden="true" className="absolute bottom-1.5 left-2 font-mono text-[10px] text-white/40">
            −12
          </span>
          {EQ_BANDS.map((band, i) => (
            <BandSlider key={band.frequency} band={band} index={i} gain={gains[i] ?? 0} />
          ))}
        </div>
        <div aria-hidden="true" className="relative h-11 border-t border-[var(--color-line)]">
          {EQ_BANDS.map((band) => (
            <span
              key={band.frequency}
              className="absolute top-1.5 -translate-x-1/2 text-center leading-tight whitespace-nowrap"
              style={{ left: `${(xOf(band.frequency) * 100).toFixed(2)}%` }}
            >
              <span className="block text-[11px] text-[var(--color-fg)]">{(band.tag ?? band.label)()}</span>
              <span className="block font-mono text-[10px] text-[var(--color-fg-muted)]">{band.short}</span>
            </span>
          ))}
        </div>
      </div>
    </section>
  )
}
