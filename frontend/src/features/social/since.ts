import { t } from '@/lib/i18n'

/** « il y a 5 min », « hier »… pour la dernière écoute d'un ami. */
export function sinceLabel(iso: string, at: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((at - new Date(iso).getTime()) / 60_000))
  if (minutes < 2) return t('à l’instant', 'just now')
  if (minutes < 60) return t(`il y a ${String(minutes)} min`, `${String(minutes)} min ago`)
  const hours = Math.round(minutes / 60)
  if (hours < 24) return t(`il y a ${String(hours)} h`, `${String(hours)} h ago`)
  const days = Math.round(hours / 24)
  if (days === 1) return t('hier', 'yesterday')
  return t(`il y a ${String(days)} j`, `${String(days)} d ago`)
}
