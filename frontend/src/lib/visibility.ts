import type { Visibility } from './types'
import { t } from './i18n'

export const VISIBILITY_LABEL: Record<Visibility, string> = {
  public: t('Publique', 'Public'),
  friends: t('Amis', 'Friends'),
  private: t('Privée', 'Private'),
}

export const VISIBILITY_HINT: Record<Visibility, string> = {
  public: t('Visible par tous les comptes de musX', 'Visible to every musX account'),
  friends: t('Visible par tes amis', 'Visible to your friends'),
  private: t('Visible par toi seul (et les invités)', 'Visible only to you (and guests)'),
}
