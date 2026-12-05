import { t } from './i18n'

/** Durée lisible : 3:07, 1:02:05. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '–'
  const total = Math.max(0, Math.round(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** Durée totale d'une playlist : « 1 h 12 min », « 42 min ». */
export function formatLongDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? t(`${h} h ${m} min`, `${h} hr ${m} min`) : t(`${h} h`, `${h} hr`)
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count > 1 ? pluralForm : singular}`
}

export const KIND_LABEL: Record<string, string> = {
  official: t('Audio officiel', 'Official audio'),
  clip: 'Clip',
  live: 'Live',
  remix: 'Remix',
  other: t('Vidéo', 'Video'),
}

/** Artiste principal d'un crédit « A, B & C feat. D » (comme le serveur, pour la page artiste). */
export function mainArtist(credit: string): string {
  return credit.split(/,|&| x | et |\bfeat\.?|\bft\.?/i)[0]?.trim() || credit.trim()
}
