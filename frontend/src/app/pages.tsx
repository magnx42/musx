import { EmptyState } from '@/ui/primitives'
import { t } from '@/lib/i18n'

export function NotFoundPage() {
  return (
    <EmptyState
      title={t('Introuvable', 'Not found')}
      body={t('Cette page n’existe pas.', 'This page doesn’t exist.')}
    />
  )
}
