/**
 * Plans de transition côté client : format (miroir de backend/src/musix/automix/planner.py),
 * plans locaux (gapless / crossfade, sans analyse), ordonnancement des automations et correction
 * de phase. Fonctions pures ou presque : testées sans navigateur.
 */
import type { Track } from '@/lib/types'

import { equalPowerCurve, planTransition, type TransitionSettings } from './transition'

export type Curve = 'linear' | 'exponential' | 'equal_power_in' | 'equal_power_out'

export interface PlanAutomation {
  param: string
  points: [number, number][]
  curve: Curve
}

export interface MixPlan {
  type: 'bass_swap' | 'filter_fade' | 'echo_out' | 'equal_power' | 'gapless'
  beatmatch: boolean
  tempo_ratio: number
  tempo_return_bars: number
  a_start: number
  b_start: number
  duration: number
  bars: number
  bar_seconds: number
  harmonic: string
  /** Beats de A par beat de B (2 : B au demi-tempo de A). Absent des plans locaux. */
  beat_multiple?: number
  /** Grilles de beats autour du chevauchement (correction de phase sur la grille réelle). */
  a_beats?: number[]
  b_beats?: number[]
  automation_a: PlanAutomation[]
  automation_b: PlanAutomation[]
  reasons: string[]
}

/** Plan local (gapless / crossfade), quand il n'y a pas d'analyse ou hors mode automix. */
export function localPlan(a: Track, b: Track, settings: TransitionSettings): MixPlan {
  const t = planTransition(a, b, settings)
  const d = t.fadeSeconds
  return {
    type: settings.mode === 'gapless' ? 'gapless' : 'equal_power',
    beatmatch: false,
    tempo_ratio: 1,
    tempo_return_bars: 0,
    a_start: t.startInA,
    b_start: t.startInB,
    duration: d,
    bars: 0,
    bar_seconds: 0,
    harmonic: 'unknown',
    automation_a: [
      {
        param: 'gain',
        points: [
          [0, 1],
          [d, 0],
        ],
        curve: 'equal_power_out',
      },
    ],
    automation_b: [
      {
        param: 'gain',
        points: [
          [0, 0],
          [d, 1],
        ],
        curve: 'equal_power_in',
      },
    ],
    reasons: [settings.mode === 'gapless' ? 'gapless' : 'crossfade'],
  }
}

/** Sous-ensemble d'AudioParam utilisé (permet de tester avec un faux paramètre). */
export interface ParamLike {
  value: number
  setValueAtTime(value: number, time: number): unknown
  linearRampToValueAtTime(value: number, time: number): unknown
  exponentialRampToValueAtTime(value: number, time: number): unknown
  setValueCurveAtTime(values: Float32Array, time: number, duration: number): unknown
  cancelScheduledValues(time: number): unknown
}

const EXP_FLOOR = 1e-4

/**
 * Programme une automation du plan sur un paramètre, à partir de l'instant audio `t0`. `scale`
 * étire les temps du plan : ils supposent A à sa vitesse d'origine ; joué à la vitesse ρ (Safari
 * garde la vitesse du mix précédent), A parcourt ses mesures en 1/ρ fois plus de temps.
 */
export function scheduleAutomation(param: ParamLike, automation: PlanAutomation, t0: number, scale = 1) {
  const points = automation.points
  const first = points[0]
  if (!first) return
  param.cancelScheduledValues(t0 + first[0] * scale)
  param.setValueAtTime(first[1], t0 + first[0] * scale)
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]
    const point = points[i]
    if (!prev || !point) continue
    const time = point[0] * scale
    const value = point[1]
    const span = time - prev[0] * scale
    if (span <= 0) {
      param.setValueAtTime(value, t0 + time)
      continue
    }
    switch (automation.curve) {
      case 'exponential':
        param.exponentialRampToValueAtTime(Math.max(value, EXP_FLOOR), t0 + time)
        break
      case 'equal_power_in':
      case 'equal_power_out': {
        // Courbe cos/sin entre la valeur précédente et la nouvelle : puissance constante.
        const shape = equalPowerCurve(automation.curve === 'equal_power_in' ? 'in' : 'out', 128)
        const from = prev[1]
        const to = value
        const lo = Math.min(from, to)
        const hi = Math.max(from, to)
        const curve = Float32Array.from(shape, (v) => lo + v * (hi - lo))
        param.setValueCurveAtTime(curve, t0 + prev[0] * scale, span)
        break
      }
      default:
        param.linearRampToValueAtTime(value, t0 + time)
    }
  }
}

/** Écart de phase maximal corrigé par la vitesse (au-delà, le cas est perdu : on laisse filer). */
export const PHASE_CORRECTION_LIMIT = 0.03
/** Temps de rattrapage visé (s) : l'écart est résorbé en ~1 s, sans à-coup audible. */
const CORRECTION_HORIZON_S = 1.0

/**
 * Vitesse de B pour rattraper l'écart de phase `error` (s, positif = B en avance), autour du
 * rapport de tempo nominal. Contrôleur proportionnel, borné à ±3 %.
 */
export function phaseCorrectedRate(nominal: number, error: number): number {
  const adjust = Math.max(
    -PHASE_CORRECTION_LIMIT,
    Math.min(PHASE_CORRECTION_LIMIT, -error / CORRECTION_HORIZON_S),
  )
  return nominal * (1 + adjust)
}

/** Médiane : filtre la gigue des lectures de `currentTime`. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

/** Index de beat fractionnaire à l'instant `t` (interpolation, extrapolation aux bords). */
export function beatIndexAt(beats: readonly number[], t: number): number {
  const n = beats.length
  if (n < 2) return 0
  let lo = 0
  let hi = n - 1
  if (t <= (beats[0] ?? 0)) lo = 0
  else if (t >= (beats[n - 1] ?? 0)) lo = n - 2
  else {
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if ((beats[mid] ?? 0) <= t) lo = mid
      else hi = mid
    }
  }
  const a = beats[lo] ?? 0
  const b = beats[lo + 1] ?? a + 1
  return lo + (t - a) / (b - a)
}

/** Instant du beat d'index fractionnaire `index` (inverse de `beatIndexAt`). */
export function timeAtBeat(beats: readonly number[], index: number): number {
  const n = beats.length
  if (n < 2) return beats[0] ?? 0
  const lo = Math.max(0, Math.min(n - 2, Math.floor(index)))
  const a = beats[lo] ?? 0
  const b = beats[lo + 1] ?? a + 1
  return a + (index - lo) * (b - a)
}

/**
 * Position où B devrait être quand A est à `aPosition`. Avec les grilles du plan : on avance de
 * beat en beat (A plus lent ou plus rapide par endroits = B suit). Sinon : rapport constant.
 */
export function expectedBPosition(plan: MixPlan, aPosition: number): number {
  const aBeats = plan.a_beats ?? []
  const bBeats = plan.b_beats ?? []
  if (aBeats.length < 2 || bBeats.length < 2) {
    return plan.b_start + plan.tempo_ratio * (aPosition - plan.a_start)
  }
  const multiple = plan.beat_multiple ?? 1
  const aIndex = beatIndexAt(aBeats, aPosition) - beatIndexAt(aBeats, plan.a_start)
  return timeAtBeat(bBeats, beatIndexAt(bBeats, plan.b_start) + aIndex / multiple)
}

/**
 * Vitesse de B (secondes de B par seconde de A) imposée par les grilles quand A est à
 * `aPosition` : la pente de `expectedBPosition`. C'est la vitesse « de base » de la correction de
 * phase : un batteur qui accélère, ou une intro plus lente que le reste du morceau (« Back in
 * Black » : 90,6 BPM contre 94,1 en moyenne), est suivi sans attendre que l'écart se creuse.
 * Sans grilles : le rapport de tempo du plan.
 */
export function gridRate(plan: MixPlan, aPosition: number): number {
  if ((plan.a_beats?.length ?? 0) < 2 || (plan.b_beats?.length ?? 0) < 2) return plan.tempo_ratio
  const h = 0.25
  const rate = (expectedBPosition(plan, aPosition + h) - expectedBPosition(plan, aPosition - h)) / (2 * h)
  // Garde-fou : une grille aberrante ne doit jamais emballer B.
  return Number.isFinite(rate) && rate > 0.5 && rate < 2 ? rate : plan.tempo_ratio
}

/** Bornes du fondu de fin quand le curseur a été placé après le point de mix. */
export const LATE_FADE_MIN_S = 3
export const LATE_FADE_MAX_S = 10

/**
 * Plan de secours après un seek au-delà de `a_start` : A continue d'où on l'a mis, puis fondu
 * à puissance constante sur ses dernières secondes (durée du crossfade réglée, 3 à 10 s ; sans
 * beatmatch ni effets ; B part de `bStart`, son début en pratique). Curseur plus près de la fin que ce fondu :
 * il part tout de suite et dure ce qu'il reste (au moins 0,3 s, anti-clic).
 */
export function planAfterSeek(
  plan: MixPlan,
  position: number,
  end: number,
  fadeSeconds: number = 6,
  bStart: number = plan.b_start,
): MixPlan {
  const fade = Math.min(LATE_FADE_MAX_S, Math.max(LATE_FADE_MIN_S, fadeSeconds))
  const start = Math.max(position, end - fade)
  const duration = Math.max(0.3, Math.min(fade, end - start))
  return {
    ...plan,
    type: 'equal_power',
    beatmatch: false,
    tempo_ratio: 1,
    tempo_return_bars: 0,
    a_start: start,
    b_start: bStart,
    duration,
    automation_a: [
      {
        param: 'gain',
        points: [
          [0, 1],
          [duration, 0],
        ],
        curve: 'equal_power_out',
      },
    ],
    automation_b: [
      {
        param: 'gain',
        points: [
          [0, 0],
          [duration, 1],
        ],
        curve: 'equal_power_in',
      },
    ],
  }
}

/**
 * Première mesure de A (T0 + k mesures, k ≥ 1) qui arrive au moins `lead` secondes après `now` :
 * là où un mix mal calé se replie en echo out (Safari, D-047).
 */
export function nextBarAfter(t0: number, bar: number, now: number, lead: number): number {
  if (bar <= 0) return now + lead
  const k = Math.max(1, Math.ceil((now + lead - t0) / bar - 1e-9))
  return t0 + k * bar
}
