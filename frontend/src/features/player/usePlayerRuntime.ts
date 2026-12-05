import { useEffect } from 'react'

import { initPlayer, setServerSync } from '@/audio/controller'
import { useKeyboardShortcuts } from '@/audio/useKeyboard'

import { useAccentFromCover } from './useAccent'

/** Démarre le lecteur une fois connecté : contrôleur, raccourcis, couleur d'ambiance. */
export function usePlayerRuntime(enabled: boolean, { serverSync = true } = {}) {
  useEffect(() => {
    if (!enabled) return
    setServerSync(serverSync)
    return initPlayer()
  }, [enabled, serverSync])
  useKeyboardShortcuts()
  useAccentFromCover()
}
