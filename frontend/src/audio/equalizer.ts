/**
 * Égaliseur de l'appareil (D-063) : 5 bandes sur le bus master, avant le limiteur. Indépendant
 * de l'EQ des decks, réservé aux transitions (bass swap, filtres).
 */
import { t } from '@/lib/i18n'

export interface EqBand {
  frequency: number
  type: BiquadFilterType
  /** Fréquence affichée sous le curseur. */
  short: string
  label: () => string
  /** Nom affiché sous le curseur (court : cinq colonnes sur un téléphone). */
  tag?: () => string
}

export const EQ_BANDS: readonly EqBand[] = [
  { frequency: 60, type: 'lowshelf', short: '60 Hz', label: () => t('Graves', 'Bass') },
  {
    frequency: 250,
    type: 'peaking',
    short: '250 Hz',
    label: () => t('Bas-médiums', 'Low mids'),
    tag: () => t('Bas-méd.', 'Low mids'),
  },
  { frequency: 1000, type: 'peaking', short: '1 kHz', label: () => t('Médiums', 'Mids') },
  { frequency: 4000, type: 'peaking', short: '4 kHz', label: () => t('Présence', 'Presence') },
  { frequency: 12000, type: 'highshelf', short: '12 kHz', label: () => t('Aigus', 'Treble') },
]

/** Q des bandes en cloche : une octave et demie, assez large pour sonner « musical ». */
export const EQ_PEAKING_Q = 0.9
export const EQ_MIN_DB = -12
export const EQ_MAX_DB = 12

export type EqGains = number[]

export const FLAT: EqGains = [0, 0, 0, 0, 0]

export interface EqPreset {
  id: string
  name: () => string
  description: () => string
  gains: EqGains
}

export const EQ_PRESETS: readonly EqPreset[] = [
  {
    id: 'flat',
    name: () => t('Plat', 'Flat'),
    description: () => t('Le son tel qu’il a été mixé.', 'The sound as it was mixed.'),
    gains: FLAT,
  },
  {
    id: 'bass',
    name: () => t('Basses', 'Bass boost'),
    description: () => t('Des graves plus ronds et plus présents.', 'Rounder, fuller low end.'),
    gains: [6, 3, 0, 0, 0],
  },
  {
    id: 'club',
    name: () => 'Club',
    description: () => t('Graves qui cognent, aigus qui brillent.', 'Punchy lows, sparkling highs.'),
    gains: [5, 1, -2, 2, 4],
  },
  {
    id: 'vocal',
    name: () => t('Voix', 'Vocals'),
    description: () => t('Les paroles passent devant.', 'Brings the vocals forward.'),
    gains: [-2, -1, 3, 3, 1],
  },
  {
    id: 'car',
    name: () => t('Voiture', 'Car'),
    description: () =>
      t(
        'Compense le bruit de la route et les petits haut-parleurs.',
        'Makes up for road noise and small speakers.',
      ),
    gains: [4, 1, -1, 2, 3],
  },
  {
    id: 'bright',
    name: () => t('Brillance', 'Bright'),
    description: () => t('Plus de détail et d’air dans les aigus.', 'More detail and air up top.'),
    gains: [0, 0, 0, 3, 5],
  },
  {
    id: 'night',
    name: () => t('Nuit', 'Late night'),
    description: () => t('Doux, sans aigus agressifs, pour écouter bas.', 'Soft and smooth, for low volume.'),
    gains: [2, 0, 0, -2, -4],
  },
]

export const DEFAULT_PRESET = 'flat'

function clampDb(value: number): number {
  return Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, Math.round(value)))
}

/** Gains enregistrés relus : 5 nombres bornés, sinon plat (stockage corrompu, ancienne version). */
export function sanitizeGains(value: unknown): EqGains {
  if (!Array.isArray(value) || value.length !== EQ_BANDS.length) return [...FLAT]
  return value.map((v) => (typeof v === 'number' && Number.isFinite(v) ? clampDb(v) : 0))
}

export function withGain(gains: EqGains, band: number, db: number): EqGains {
  return gains.map((g, i) => (i === band ? clampDb(db) : g))
}

/** Préréglage qui correspond exactement aux gains, ou null (réglage personnalisé). */
export function matchPreset(gains: EqGains): EqPreset | null {
  return EQ_PRESETS.find((p) => p.gains.every((g, i) => g === gains[i])) ?? null
}

export function isFlat(gains: EqGains): boolean {
  return gains.every((g) => g === 0)
}

/**
 * Atténuation avant le limiteur : la plus forte bande montée, compensée entièrement. Un morceau
 * normalisé (-14 LUFS, crêtes ≤ -1 dBTP) ne fait donc jamais pomper le limiteur.
 */
/** Booster de volume (D-068) : gain ajouté avant le limiteur, en dB. */
export const BOOST_MAX_DB = 12
/** Au-delà, le limiteur travaille beaucoup : le son peut perdre du relief. */
export const BOOST_WARN_DB = 6

export function sanitizeBoost(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.round(Math.max(0, Math.min(BOOST_MAX_DB, value)))
}

export function preampDb(gains: EqGains): number {
  return -Math.max(0, ...gains)
}

/** Fréquences (log) où l'on trace la courbe de réponse. */
export function responseFrequencies(points = 96): Float32Array<ArrayBuffer> {
  const out = new Float32Array(points)
  const lo = Math.log10(20)
  const hi = Math.log10(20000)
  for (let i = 0; i < points; i++) out[i] = 10 ** (lo + ((hi - lo) * i) / (points - 1))
  return out
}
