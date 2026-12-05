import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { player } from '@/audio/controller'
import type { EngineDebug } from '@/audio/engine'
import { api } from '@/lib/api'
import { t } from '@/lib/i18n'
import type { Track } from '@/lib/types'
import { useDebugMix } from '@/stores/debugMix'

interface Analysis {
  bpm: number
  camelot: string | null
  beats: number[]
  downbeats: number[]
  waveform: number[]
  duration: number
  mixable: boolean
}

/** Fenêtre affichée autour de la tête de lecture (s). */
const WINDOW_S = 16

function useAnalysis(track: Track | null) {
  return useQuery({
    queryKey: ['analysis', track?.id],
    queryFn: () => api.get<Analysis>(`/api/tracks/${String(track?.id)}/analysis`),
    enabled: track !== null,
    staleTime: Infinity,
    retry: false,
  })
}

/**
 * Mode debug mix (caché) : formes d'onde des deux decks, grille de beats, zone de transition et
 * écart de phase en direct. Maj+D sur desktop ; appui long sur « En lecture » en plein écran.
 */
export function DebugMix() {
  const open = useDebugMix((s) => s.open)
  const toggle = useDebugMix((s) => s.toggle)
  const [debug, setDebug] = useState<EngineDebug | null>(null)

  useEffect(() => {
    if (!open) return
    let frame = 0
    const loop = () => {
      setDebug(player.debug())
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [open])

  const a = useAnalysis(debug?.aTrack ?? null)
  const b = useAnalysis(debug?.bTrack ?? null)
  if (!open || !debug) return null
  const plan = debug.active ?? debug.plan
  const phase = debug.phaseErrorMs

  return (
    <aside
      aria-label="Debug mix"
      className="fixed inset-x-2 top-2 z-50 rounded-2xl border border-[var(--color-line)] bg-black/85 p-3 font-mono text-[11px] text-white/90 shadow-2xl backdrop-blur md:inset-x-auto md:right-4 md:w-[34rem]"
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-bold tracking-widest text-[var(--color-pink-300)]">DEBUG MIX</span>
        <button
          type="button"
          aria-label={t('Fermer le debug', 'Close debug')}
          onClick={toggle}
          className="grid size-8 place-items-center rounded-lg hover:bg-white/10"
        >
          <X className="size-4" />
        </button>
      </div>
      <Lane
        label="A"
        track={debug.aTrack}
        analysis={a.data}
        position={debug.aPosition}
        transition={plan ? [plan.a_start, plan.a_start + plan.duration] : null}
      />
      <Lane
        label="B"
        track={debug.bTrack}
        analysis={b.data}
        position={debug.bPosition}
        transition={plan ? [plan.b_start, plan.b_start + plan.duration * plan.tempo_ratio] : null}
      />
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5">
        <dt className="text-white/50">{t('plan', 'plan')}</dt>
        <dd>
          {plan
            ? t(
                `${plan.type} · ${String(plan.bars)} mes · ${plan.duration.toFixed(1)} s`,
                `${plan.type} · ${String(plan.bars)} bars · ${plan.duration.toFixed(1)} s`,
              )
            : '—'}
        </dd>
        <dt className="text-white/50">tempo B</dt>
        <dd>
          ×{debug.bRate.toFixed(4)} {plan ? `(plan ×${plan.tempo_ratio.toFixed(4)})` : ''}
        </dd>
        <dt className="text-white/50">{t('écart de phase', 'phase error')}</dt>
        <dd
          className={
            phase === null
              ? ''
              : Math.abs(phase) < 15
                ? 'text-emerald-300'
                : Math.abs(phase) < 30
                  ? 'text-amber-300'
                  : 'text-red-400'
          }
        >
          {phase === null
            ? t('— (pas de beatmatch en cours)', '— (no beatmatch in progress)')
            : `${phase.toFixed(1)} ms`}
        </dd>
        <dt className="text-white/50">{t('retard déclencheur', 'trigger delay')}</dt>
        <dd>{debug.lateMs === null ? '—' : `${String(debug.lateMs)} ms`}</dd>
        <dt className="text-white/50">{t('harmonie', 'harmony')}</dt>
        <dd>
          {a.data?.camelot ?? '?'} → {b.data?.camelot ?? '?'} {plan ? `(${plan.harmonic})` : ''}
        </dd>
        <dt className="text-white/50">BPM</dt>
        <dd>
          {a.data?.bpm.toFixed(2) ?? '?'} → {b.data?.bpm.toFixed(2) ?? '?'}
        </dd>
      </dl>
      {plan && plan.reasons.length > 0 && <p className="mt-2 text-white/60">{plan.reasons.join(' · ')}</p>}
    </aside>
  )
}

function Lane({
  label,
  track,
  analysis,
  position,
  transition,
}: {
  label: string
  track: Track | null
  analysis: Analysis | undefined
  position: number
  transition: [number, number] | null
}) {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const element = canvas.current
    const ctx = element?.getContext('2d')
    if (!element || !ctx) return
    const ratio = window.devicePixelRatio || 1
    const width = element.clientWidth * ratio
    const height = element.clientHeight * ratio
    element.width = width
    element.height = height
    ctx.clearRect(0, 0, width, height)
    if (!analysis) return
    const start = position - WINDOW_S / 2
    const x = (time: number) => ((time - start) / WINDOW_S) * width
    // Zone de transition.
    if (transition) {
      ctx.fillStyle = 'rgba(199, 36, 177, 0.18)'
      ctx.fillRect(x(transition[0]), 0, x(transition[1]) - x(transition[0]), height)
    }
    // Forme d'onde.
    const wf = analysis.waveform
    const binSeconds = analysis.duration / wf.length
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)'
    for (let px = 0; px < width; px += 2 * ratio) {
      const time = start + (px / width) * WINDOW_S
      const peak = wf[Math.floor(time / binSeconds)] ?? 0
      const h = peak * height * 0.9
      ctx.fillRect(px, (height - h) / 2, ratio, h)
    }
    // Grille : beats fins, downbeats épais.
    const downbeats = new Set(analysis.downbeats.map((beat) => beat.toFixed(3)))
    for (const beat of analysis.beats) {
      if (beat < start || beat > start + WINDOW_S) continue
      const isBar = downbeats.has(beat.toFixed(3))
      ctx.fillStyle = isBar ? 'rgba(255, 126, 227, 0.95)' : 'rgba(255, 126, 227, 0.35)'
      ctx.fillRect(x(beat), 0, isBar ? 2 * ratio : ratio, height)
    }
    // Tête de lecture.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(width / 2 - ratio, 0, 2 * ratio, height)
  }, [analysis, position, transition])

  return (
    <div className="mb-1.5">
      <div className="mb-0.5 flex justify-between text-white/60">
        <span>
          {label} · {track?.title ?? '—'}
        </span>
        <span>{position.toFixed(2)} s</span>
      </div>
      <canvas ref={canvas} className="h-12 w-full rounded-lg bg-white/5" />
      {track && !analysis && (
        <p className="text-amber-300">{t('pas d’analyse pour ce morceau', 'no analysis for this track')}</p>
      )}
    </div>
  )
}
