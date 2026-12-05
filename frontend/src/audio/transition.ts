/**
 * Calcul des transitions (fonctions pures, testées).
 *
 * Les positions sont des secondes dans le fichier. Un morceau « utile » va de `trim_start_s`
 * à `trim_end_s` (début et fin des silences rognés, stockés en métadonnées).
 */

export type TransitionMode = 'gapless' | 'crossfade' | 'automix'

export interface TransitionSettings {
  mode: TransitionMode
  /** Durée du fondu en mode crossfade (1 à 12 s). */
  crossfadeSeconds: number
  /** Plafond de durée de toute transition. */
  maxTransitionSeconds: number
}

export interface TimedTrack {
  duration_s: number
  trim_start_s: number
  trim_end_s: number | null
}

export interface TransitionPlan {
  /** Position dans le morceau sortant (A) où démarre le morceau entrant (B). */
  startInA: number
  /** Position de départ dans B. */
  startInB: number
  /** Durée du fondu (0 = enchaînement sec, avec un micro-fondu anti-clic). */
  fadeSeconds: number
}

/** Micro-fondu anti-clic du gapless : imperceptible, évite la discontinuité d'échantillon. */
export const GAPLESS_FADE_S = 0.02

export function usefulStart(track: TimedTrack): number {
  return Math.max(0, Math.min(track.trim_start_s, track.duration_s))
}

export function usefulEnd(track: TimedTrack): number {
  const end = track.trim_end_s ?? track.duration_s
  return Math.max(usefulStart(track), Math.min(end, track.duration_s))
}

export function usefulLength(track: TimedTrack): number {
  return usefulEnd(track) - usefulStart(track)
}

export function planTransition(a: TimedTrack, b: TimedTrack, settings: TransitionSettings): TransitionPlan {
  const startInB = usefulStart(b)
  const endA = usefulEnd(a)
  if (settings.mode === 'gapless') {
    // B démarre exactement quand le son de A s'arrête ; le reste de A n'est que silence.
    return { startInA: endA, startInB, fadeSeconds: GAPLESS_FADE_S }
  }
  // Crossfade (et automix tant que l'analyse n'existe pas : repli documenté en phase 4).
  const requested = Math.min(settings.crossfadeSeconds, settings.maxTransitionSeconds)
  // Jamais plus d'un tiers de l'un ou l'autre morceau : un titre court reste audible.
  const fade = Math.max(GAPLESS_FADE_S, Math.min(requested, usefulLength(a) / 3, usefulLength(b) / 3))
  return { startInA: Math.max(usefulStart(a), endA - fade), startInB, fadeSeconds: fade }
}

/** Courbes de fondu à puissance constante (cos/sin) : pas de creux de volume au milieu. */
export function equalPowerCurve(direction: 'in' | 'out', points = 256): Float32Array {
  const curve = new Float32Array(points)
  for (let i = 0; i < points; i++) {
    const x = i / (points - 1)
    curve[i] = direction === 'in' ? Math.sin((x * Math.PI) / 2) : Math.cos((x * Math.PI) / 2)
  }
  return curve
}
