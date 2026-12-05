import { registerSW } from 'virtual:pwa-register'

import { toast } from '@/stores/toasts'
import { t } from '@/lib/i18n'

/** Service worker (prod uniquement) : app shell en cache, mise à jour silencieuse. */
export function registerServiceWorker() {
  if (import.meta.env.DEV || !('serviceWorker' in navigator)) return
  registerSW({
    immediate: true,
    onOfflineReady() {
      toast.info(t('musX est prête à s’ouvrir hors connexion', 'musX is ready to open offline'))
    },
    onRegisterError() {
      // Contexte non sécurisé (http sur IP locale) : pas de service worker, l'app marche quand même.
    },
  })
}
