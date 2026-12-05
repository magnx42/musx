/** Logique de file d'attente (pure, testée). */

export type RepeatMode = 'off' | 'all' | 'one'

/**
 * Index suivant. `auto` = fin naturelle du morceau (le repeat « one » rejoue le même) ;
 * sinon c'est un « suivant » demandé par l'utilisateur (on avance toujours).
 */
export function nextIndex(length: number, index: number, repeat: RepeatMode, auto: boolean): number | null {
  if (length === 0) return null
  if (auto && repeat === 'one') return index
  if (index + 1 < length) return index + 1
  return repeat === 'all' || (!auto && repeat === 'one') ? 0 : null
}

/** « Précédent » : au-delà de 3 s, on revient au début du morceau en cours. */
export const RESTART_THRESHOLD_S = 3

export function previousAction(
  index: number,
  position: number,
  length: number,
  repeat: RepeatMode,
): { kind: 'restart' } | { kind: 'jump'; index: number } {
  if (position > RESTART_THRESHOLD_S || length === 0) return { kind: 'restart' }
  if (index > 0) return { kind: 'jump', index: index - 1 }
  return repeat === 'all' ? { kind: 'jump', index: length - 1 } : { kind: 'restart' }
}

/** Fisher-Yates, avec un générateur injectable pour les tests. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const a = copy[i] as T
    copy[i] = copy[j] as T
    copy[j] = a
  }
  return copy
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const copy = [...items]
  const [moved] = copy.splice(from, 1)
  if (moved === undefined) return copy
  copy.splice(Math.max(0, Math.min(to, copy.length)), 0, moved)
  return copy
}

/** Nouvel index du morceau en cours après déplacement d'un élément de `from` à `to`. */
export function indexAfterMove(current: number, from: number, to: number): number {
  if (from === current) return to
  if (from < current && to >= current) return current - 1
  if (from > current && to <= current) return current + 1
  return current
}
