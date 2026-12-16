/** Saison de la rétro (D-063) : décembre pour l'année en cours, janvier pour celle qui finit. */

/** Année proposée sur l'accueil, ou null hors saison. */
export function retroSeason(now = new Date()): number | null {
  if (now.getMonth() === 11) return now.getFullYear()
  if (now.getMonth() === 0) return now.getFullYear() - 1
  return null
}

/** Année ouverte par /retro : en janvier, celle qui vient de finir. */
export function defaultYear(now = new Date()): number {
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear()
}
