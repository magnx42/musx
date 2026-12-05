import { currentTrack, usePlayer } from '@/stores/player'

/** État d'une source (playlist, Favoris…) pour ses boutons : est-ce elle qui joue ? */
export function useSourceState(context: string): { active: boolean; playing: boolean } {
  const active = usePlayer((s) => s.context === context)
  const playing = usePlayer((s) => s.playing)
  return { active, playing: active && playing }
}

/** État d'un morceau pour son bouton lecture/pause. */
export function useTrackState(trackId: number): { active: boolean; playing: boolean } {
  const active = usePlayer((s) => currentTrack(s)?.id === trackId)
  const playing = usePlayer((s) => s.playing)
  return { active, playing: active && playing }
}
