/**
 * Time-stretch du navigateur (`playbackRate` + `preservesPitch`) : ce que chaque moteur fait
 * réellement, mesuré (D-047). Fonctions pures, testées.
 *
 * Deux faits mesurés changent la façon de caler B sur A :
 * 1. Le son étiré ne sort pas au moment qu'annonce `currentTime`. Le décalage dépend du moteur et
 *    de la vitesse, et vaut 0 à la vitesse 1 (pas d'étirement) : Chromium, vitesse < 1 : le son
 *    sort ~19 ms AVANT ; vitesse > 1 : à l'heure. WebKit (Safari) : ~63 ms APRÈS entre 0,96 et
 *    1,04, davantage au-delà. Caler les `currentTime` ne suffit donc pas : on vise la position
 *    décalée de cette latence.
 * 2. WebKit coupe le son 0,1 à 0,4 s (et fige `currentTime` ~0,6 s) à CHAQUE changement de
 *    vitesse pendant la lecture. Sur Safari, la vitesse de B est donc fixée une seule fois, avant
 *    `play()`, et n'est plus jamais touchée tant qu'il est audible (pas de correction de phase par
 *    la vitesse, pas de retour progressif au tempo d'origine).
 */

export type StretchEngine = 'blink' | 'webkit' | 'other'

export interface StretchProfile {
  engine: StretchEngine
  /** Retard (s) du son sur `currentTime` à la vitesse `rate`, relatif à la vitesse 1 (0 à 1). */
  latency: (rate: number) => number
  /** Vitesse modifiable pendant la lecture sans coupure (correction de phase continue). */
  continuousRate: boolean
}

/**
 * Moteur de rendu audio. Sur iPhone/iPad, tous les navigateurs (Chrome compris : « CriOS ») sont
 * WebKit ; un iPad en mode bureau s'annonce « Macintosh » avec un écran tactile.
 */
export function detectEngine(userAgent: string, maxTouchPoints = 0): StretchEngine {
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  if (ios) return 'webkit'
  if (/Chrome\/|Chromium\/|Edg\//.test(userAgent)) return 'blink'
  if (/AppleWebKit\//.test(userAgent) && /Safari\//.test(userAgent)) return 'webkit'
  return 'other'
}

/** Chromium, vitesse < 1 : son en avance (mesuré : −16 à −27 ms, médiane −19 ms, 8 vitesses). */
export const BLINK_SLOW_LATENCY_S = -0.019

/** WebKit (macOS, Playwright) : retard mesuré par vitesse ; interpolé, borné aux extrémités. */
const WEBKIT_LATENCY: readonly (readonly [number, number])[] = [
  [0.92, 0.086],
  [0.96, 0.062],
  [1.04, 0.063],
  [1.08, 0.131],
]

/** Écart à 1 en dessous duquel la vitesse est considérée comme exactement 1 (pas d'étirement). */
const UNITY_EPSILON = 1e-6

function interpolate(table: readonly (readonly [number, number])[], x: number): number {
  const first = table[0]
  const last = table[table.length - 1]
  if (!first || !last) return 0
  if (x <= first[0]) return first[1]
  if (x >= last[0]) return last[1]
  for (let i = 1; i < table.length; i++) {
    const hi = table[i]
    const lo = table[i - 1]
    if (hi && lo && x <= hi[0]) return lo[1] + ((x - lo[0]) / (hi[0] - lo[0])) * (hi[1] - lo[1])
  }
  return last[1]
}

export function profileFor(engine: StretchEngine): StretchProfile {
  switch (engine) {
    case 'blink':
      return {
        engine,
        latency: (rate) => (rate < 1 - UNITY_EPSILON ? BLINK_SLOW_LATENCY_S : 0),
        continuousRate: true,
      }
    case 'webkit':
      return {
        engine,
        latency: (rate) => (Math.abs(rate - 1) < UNITY_EPSILON ? 0 : interpolate(WEBKIT_LATENCY, rate)),
        continuousRate: false,
      }
    default:
      // Firefox (SoundTouch) : non mesuré ; correction continue, sans compensation.
      return { engine, latency: () => 0, continuousRate: true }
  }
}

/**
 * Côté de 1 où reste la vitesse de B pendant toute la correction de phase. Sur Chromium la latence
 * change brutalement en passant 1 (−19 ms ↔ 0) : osciller autour de 1 ferait sauter la phase
 * audible. Tempo nettement différent : le côté du tempo ; proche de 1 : celui qui rattrape l'écart
 * de départ (B en avance → plus lent).
 */
export type RateSide = 'below' | 'above'

export function chooseSide(nominal: number, error: number): RateSide {
  if (nominal < 0.99) return 'below'
  if (nominal > 1.01) return 'above'
  return error > 0 ? 'below' : 'above'
}

/** Plus grande vitesse du côté « below » (Chromium étire dès qu'on quitte 1). */
export const BELOW_MAX_RATE = 0.9995

export function clampToSide(rate: number, side: RateSide): number {
  return side === 'below' ? Math.min(rate, BELOW_MAX_RATE) : Math.max(rate, 1)
}
