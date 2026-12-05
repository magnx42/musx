import { useEffect } from 'react'

import { syncOfflinePlaylists, useOffline } from '@/lib/offline'

/** Connecté et en ligne : complète les playlists téléchargées (morceaux ajoutés depuis). */
export function useOfflineSync(enabled: boolean) {
  const online = useOffline((s) => s.online)
  useEffect(() => {
    if (!enabled || !online || !('caches' in window)) return
    const timer = window.setTimeout(() => void syncOfflinePlaylists(), 5000) // après le démarrage
    return () => {
      window.clearTimeout(timer)
    }
  }, [enabled, online])
}
