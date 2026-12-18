import { useEffect } from 'react'

import { request } from '@/lib/api'
import { currentTrack, usePlayer, type PlayerState } from '@/stores/player'

/** Battement pendant la lecture : recale la position vue par les amis. */
export const PRESENCE_HEARTBEAT_MS = 60_000

interface Presence {
  track_id: number | null
  playing: boolean
  position: number
}

function snapshot(state: PlayerState): Presence {
  const track = currentTrack(state)
  return {
    track_id: track?.id ?? null,
    playing: Boolean(track) && state.playing,
    position: Math.max(0, Math.round(state.position * 10) / 10),
  }
}

function send(presence: Presence, keepalive = false): void {
  void request('/api/listening', {
    method: 'PUT',
    body: JSON.stringify(presence),
    keepalive,
  }).catch(() => undefined)
}

/**
 * Écoute en cours partagée avec les amis (D-064) : signale chaque changement de morceau et
 * chaque lecture / pause, puis bat toutes les minutes pendant la lecture. Coupé dans les
 * réglages : rien ne part (et le serveur, lui, a déjà tout effacé).
 */
export function useListeningPresence(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    let last = snapshot(usePlayer.getState())
    // Rien de partagé avant la première vraie lecture : une file restaurée en pause à
    // l'ouverture de l'app n'a pas à s'afficher « en pause » chez les amis.
    let started = last.playing
    if (started) send(last)

    const unsubscribe = usePlayer.subscribe((state) => {
      const next = snapshot(state)
      if (next.track_id === last.track_id && next.playing === last.playing) return
      last = next
      started ||= next.playing
      if (started) send(next)
    })
    const heartbeat = window.setInterval(() => {
      const now = snapshot(usePlayer.getState())
      if (now.playing) send(now)
    }, PRESENCE_HEARTBEAT_MS)
    // Fermeture de l'app : la musique s'arrête, les amis n'ont plus rien à voir.
    const onHide = (event: PageTransitionEvent) => {
      if (!event.persisted) send({ track_id: null, playing: false, position: 0 }, true)
    }
    window.addEventListener('pagehide', onHide)
    return () => {
      unsubscribe()
      window.clearInterval(heartbeat)
      window.removeEventListener('pagehide', onHide)
    }
  }, [enabled])
}
