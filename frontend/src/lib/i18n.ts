/**
 * Langue de l'interface : une seule par instance, réglée sur le serveur (`MUSIX_LANGUAGE`, fr
 * par défaut, ou en) et lue par `GET /api/meta`. Chaque texte est écrit dans les deux langues à
 * l'endroit où il sert : `t('Texte', 'Text')`.
 *
 * La dernière langue connue est gardée sur l'appareil : l'app s'affiche tout de suite (hors ligne
 * compris) ; si le serveur en annonce une autre, la page se recharge une fois.
 */

export type Language = 'fr' | 'en'

const STORAGE_KEY = 'musx-language'

function stored(): Language {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'fr'
  } catch {
    return 'fr'
  }
}

let language: Language = stored()
if (typeof document !== 'undefined') document.documentElement.lang = language

export function getLanguage(): Language {
  return language
}

/** Le texte dans la langue de l'instance. */
export function t(fr: string, en: string): string {
  return language === 'en' ? en : fr
}

/** Pour `Intl` / `toLocaleString`. */
export function locale(): string {
  return language === 'en' ? 'en-US' : 'fr-FR'
}

/** Tests uniquement. */
export function setLanguageForTests(next: Language): void {
  language = next
}

/** Au démarrage : aligne l'appareil sur la langue du serveur (rechargement si elle a changé). */
export async function syncLanguage(): Promise<void> {
  let next: Language
  try {
    const response = await fetch('/api/meta', { credentials: 'same-origin', redirect: 'manual' })
    if (!response.ok) return
    const body = (await response.json()) as { language?: string }
    next = body.language === 'en' ? 'en' : 'fr'
  } catch {
    return // hors ligne : on garde la dernière langue connue
  }
  if (next === language) return
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    return
  }
  window.location.reload()
}
