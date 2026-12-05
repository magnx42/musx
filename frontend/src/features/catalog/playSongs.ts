import { player } from '@/audio/controller'
import { shuffled } from '@/audio/queue'
import { remote } from '@/audio/remote'
import type { Suggestion, Track } from '@/lib/types'

/**
 * « Lire » d'une liste de titres YouTube (artiste, album, mix) : les titres déjà prêts dans
 * l'ordre (ou mélangés) ; s'il n'y en a aucun, le premier (téléchargé puis lancé) et la radio.
 */
export async function playSongs(songs: Suggestion[], context: string, shuffle: boolean, extra: Track[] = []) {
  const ready = [
    ...songs.flatMap((s) => (s.track ? [s.track] : [])),
    ...extra.filter((t) => !songs.some((s) => s.track?.id === t.id)),
  ]
  if (ready.length) {
    await player.playTracks(shuffle ? shuffled(ready) : ready, 0, context)
    return
  }
  const first = shuffle ? songs[Math.floor(Math.random() * songs.length)] : songs[0]
  if (first) remote({ song: first, trackId: null }, { kind: 'play' })
}
