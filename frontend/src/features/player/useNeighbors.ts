import { player } from '@/audio/controller'
import type { Track } from '@/lib/types'
import { usePlayer } from '@/stores/player'

/** Morceaux voisins pour l'aperçu du swipe (recalculés quand la file ou la position change). */
export function useNeighbors(): { previous: Track | null; next: Track | null } {
  usePlayer((s) => s.queue)
  usePlayer((s) => s.index)
  usePlayer((s) => s.repeat)
  return player.neighbors()
}
