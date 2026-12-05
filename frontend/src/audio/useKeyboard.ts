import { useEffect } from 'react'

import { useDebugMix } from '@/stores/debugMix'
import { usePlayer } from '@/stores/player'

import { player } from './controller'

/**
 * Raccourcis clavier (desktop). Ignorés quand on tape dans un champ.
 * Espace : lecture/pause · ←/→ : ±5 s (Maj : ±30 s) · ↑/↓ : volume · M : muet
 * N / P : suivant / précédent · S : aléatoire · R : répétition · F : plein écran
 */
export function useKeyboardShortcuts() {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        target?.closest('input, textarea, select, [contenteditable="true"], dialog[open]')
      ) {
        return
      }
      // Maj+D : mode debug mix (caché).
      if (event.shiftKey && event.key.toLowerCase() === 'd') {
        event.preventDefault()
        useDebugMix.getState().toggle()
        return
      }
      const state = usePlayer.getState()
      const step = event.shiftKey ? 30 : 5
      const actions: Record<string, () => void> = {
        ' ': () => void player.toggle(),
        ArrowRight: () => {
          player.seekBy(step)
        },
        ArrowLeft: () => {
          player.seekBy(-step)
        },
        ArrowUp: () => {
          state.setVolume(state.volume + 0.05)
        },
        ArrowDown: () => {
          state.setVolume(state.volume - 0.05)
        },
        m: () => {
          state.toggleMute()
        },
        n: () => void player.next(),
        p: () => void player.previous(),
        s: () => {
          state.toggleShuffle()
        },
        r: () => {
          state.cycleRepeat()
        },
        f: () => {
          state.setFullscreen(!state.fullscreen)
        },
      }
      const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key]
      if (!action) return
      // Espace sur un bouton : on laisse le bouton gérer (sinon double déclenchement).
      if (event.key === ' ' && target?.closest('button, a')) return
      event.preventDefault()
      action()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
    }
  }, [])
}
