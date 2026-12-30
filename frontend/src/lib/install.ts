/**
 * Installation sur l'écran d'accueil (D-073) : faut-il montrer l'aide, et laquelle ?
 * iOS n'offre aucun bouton d'installation aux sites : on ne peut qu'expliquer les gestes.
 */

/**
 * `safari` (iOS 26 et plus : « Partager » est rangé sous •••), `safari-old`, `ios-other` : gestes à
 * expliquer ; `android` : bouton si le navigateur le permet.
 */
export type InstallTarget = 'safari' | 'safari-old' | 'ios-other' | 'android' | null

const STORAGE_KEY = 'musx-install-hint'
const LATER_MS = 7 * 24 * 60 * 60 * 1000

export function installTarget(
  userAgent: string,
  { standalone, touchPoints }: { standalone: boolean; touchPoints: number },
): InstallTarget {
  if (standalone) return null
  // iPadOS se présente comme un Mac : seul l'écran tactile le distingue.
  if (/iPhone|iPad|iPod/.test(userAgent) || (userAgent.includes('Macintosh') && touchPoints > 1)) {
    if (/CriOS|FxiOS|EdgiOS|OPT\//.test(userAgent)) return 'ios-other'
    // Le numéro d'iOS est figé dans l'agent (18_7) : seul « Version/ » suit la vraie version.
    return Number(/Version\/(\d+)/.exec(userAgent)?.[1] ?? 0) >= 26 ? 'safari' : 'safari-old'
  }
  return userAgent.includes('Android') ? 'android' : null
}

export function currentInstallTarget(): InstallTarget {
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  return installTarget(navigator.userAgent, { standalone, touchPoints: navigator.maxTouchPoints })
}

/** `never` : masquée pour de bon ; un nombre : masquée jusqu'à cette date. */
export function hintHidden(stored: string | null, now: number): boolean {
  return stored === 'never' || (stored !== null && Number(stored) > now)
}

export function isHintHidden(): boolean {
  try {
    return hintHidden(localStorage.getItem(STORAGE_KEY), Date.now())
  } catch {
    return false
  }
}

export function hideHint(forever: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, forever ? 'never' : String(Date.now() + LATER_MS))
  } catch {
    // Stockage refusé (navigation privée) : la bulle reviendra à la prochaine ouverture.
  }
}
