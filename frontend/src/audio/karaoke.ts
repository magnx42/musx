/**
 * Karaoké (D-050) : quand il est actif, le lecteur joue l'instrumental (voix retirée) à la place
 * de l'original — même durée, même calage : l'automix marche tel quel. L'instrumental se prépare
 * sur le serveur (~1 à 3 min) pour le morceau en cours et les 2 suivants ; il prend le relais
 * dès qu'il est prêt, à la même position.
 */
import { create } from 'zustand'

import { player, setEngineTrackTransform } from '@/audio/controller'
import { request } from '@/lib/api'
import type { Track } from '@/lib/types'
import { currentTrack, usePlayer } from '@/stores/player'

interface KaraokeState {
  on: boolean
  /** Instrumentaux demandés au serveur, pas encore prêts. */
  pending: number[]
}

export const useKaraoke = create<KaraokeState>(() => ({ on: false, pending: [] }))

setEngineTrackTransform((track: Track) =>
  useKaraoke.getState().on && track.karaoke_url ? { ...track, audio_url: track.karaoke_url } : track,
)

const AHEAD = 2

/** Demande les instrumentaux manquants : morceau en cours et les suivants. */
function prepareAround() {
  const state = usePlayer.getState()
  const tracks = state.queue.slice(state.index, state.index + 1 + AHEAD).map((i) => i.track)
  for (const track of tracks) {
    if (track.karaoke_url || useKaraoke.getState().pending.includes(track.id)) continue
    useKaraoke.setState((s) => ({ pending: [...s.pending, track.id] }))
    void request<Track>(`/api/tracks/${String(track.id)}/karaoke`, { method: 'POST' })
      .then((fresh) => {
        if (fresh.karaoke_url) karaokeReady(fresh)
      })
      .catch(() => {
        useKaraoke.setState((s) => ({ pending: s.pending.filter((id) => id !== track.id) }))
      })
  }
}

export function setKaraoke(on: boolean) {
  if (useKaraoke.getState().on === on) return
  useKaraoke.setState({ on })
  if (on) prepareAround()
  // L'autre version du morceau en cours, à la même position (instrumental ↔ original).
  void player.reloadCurrent()
}

/** Instrumental prêt (réponse ou événement « karaoke ») : on le prend s'il joue. */
export function karaokeReady(track: Track) {
  useKaraoke.setState((s) => ({ pending: s.pending.filter((id) => id !== track.id) }))
  player.trackAnalyzed(track) // met le morceau à jour dans la file (adresse de l'instrumental)
  if (useKaraoke.getState().on && currentTrack(usePlayer.getState())?.id === track.id) {
    void player.reloadCurrent()
  }
}

// Karaoké actif : chaque nouveau morceau en cours fait préparer les suivants.
usePlayer.subscribe((next, prev) => {
  if (useKaraoke.getState().on && (next.index !== prev.index || next.queue !== prev.queue)) prepareAround()
})
