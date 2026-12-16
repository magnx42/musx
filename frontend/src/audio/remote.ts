/**
 * Sons pas encore téléchargés (recherche, recommandations) traités « comme s'ils l'étaient »
 * (D-032) : on demande l'action tout de suite (lire, lire ensuite, file, playlist), le serveur
 * télécharge (~10 s), et l'action s'exécute dès que le fichier est jouable. Rien n'attend
 * l'analyse : l'automix de fin arrive pendant l'écoute (événement « analysis »).
 */
import { create } from 'zustand'

import { api } from '@/lib/api'
import { t } from '@/lib/i18n'
import type { Job, RadioItem, Track } from '@/lib/types'
import { usePlayer } from '@/stores/player'
import { toast } from '@/stores/toasts'

export interface RemoteSong {
  youtube_id: string
  title: string
  artists: string[]
  album: string | null
  duration_s: number | null
  thumbnail: string | null
  /** SourceKind côté recherche ; chaîne libre côté radio. */
  kind: string
}

export type RemoteAction =
  | { kind: 'play' }
  | { kind: 'radio' }
  | { kind: 'next' }
  | { kind: 'queue' }
  | { kind: 'download' }
  | { kind: 'playlist'; playlistId: number; name: string }

export interface RemotePending {
  jobId: number
  action: RemoteAction
  progress: number
  title: string
}

interface RemoteState {
  pending: Record<string, RemotePending>
}

export const useRemote = create<RemoteState>()(() => ({ pending: {} }))

export interface RemoteDeps {
  /** Au toucher (geste) : contexte audio + déverrouillage iOS de la lecture différée. */
  prime: () => void
  play: (track: Track) => Promise<void>
  /** Le morceau puis des sons similaires, sans fin. */
  radio: (track: Track) => Promise<void>
}

let deps: RemoteDeps | null = null
let timer = 0

export function setRemoteDeps(d: RemoteDeps) {
  deps = d
}

function setPending(youtubeId: string, value: RemotePending | null) {
  const rest = Object.fromEntries(
    Object.entries(useRemote.getState().pending).filter(([key]) => key !== youtubeId),
  )
  useRemote.setState({ pending: value ? { ...rest, [youtubeId]: value } : rest })
}

async function perform(track: Track, action: RemoteAction) {
  const state = usePlayer.getState()
  const hasQueue = state.queue.length > 0 && state.index >= 0
  switch (action.kind) {
    case 'play':
      await deps?.play(track)
      return
    case 'radio':
      await deps?.radio(track)
      return
    case 'next':
      if (!hasQueue) await deps?.play(track)
      else {
        state.insertNext([track])
        toast.success(t(`« ${track.title} » jouera ensuite`, `“${track.title}” will play next`))
      }
      return
    case 'queue':
      if (!hasQueue) await deps?.play(track)
      else {
        state.append([track])
        toast.success(t(`« ${track.title} » ajouté à la file`, `“${track.title}” added to queue`))
      }
      return
    case 'download':
      toast.success(t(`« ${track.title} » est dans ta bibliothèque`, `“${track.title}” is in your library`))
      return
    case 'playlist':
      toast.success(t(`Ajouté à « ${action.name} »`, `Added to “${action.name}”`))
      return
  }
}

async function poll() {
  timer = 0
  const entries = Object.entries(useRemote.getState().pending)
  if (!entries.length) return
  try {
    const query = entries.map(([, p]) => `jobs=${String(p.jobId)}`).join('&')
    const items = await api.get<RadioItem[]>(`/api/radio/status?${query}`)
    for (const item of items) {
      const entry = entries.find(([, p]) => p.jobId === item.job_id)
      if (!entry) continue
      const [youtubeId, pending] = entry
      if (item.downloaded && item.track) {
        setPending(youtubeId, null)
        await perform(item.track, pending.action)
      } else if (item.status === 'error') {
        setPending(youtubeId, null)
        toast.error(
          t(`« ${pending.title} » : téléchargement impossible`, `“${pending.title}”: download failed`),
        )
      } else {
        setPending(youtubeId, { ...pending, progress: item.progress })
      }
    }
  } catch {
    // réseau : on réessaie
  }
  if (Object.keys(useRemote.getState().pending).length) timer = window.setTimeout(() => void poll(), 1000)
}

/**
 * Lance `action` sur un son, téléchargé ou non. `trackId` : déjà dans la bibliothèque (rien à
 * télécharger). À appeler dans le geste de l'utilisateur (déverrouillage iOS).
 */
export async function runRemote(song: RemoteSong, action: RemoteAction, trackId: number | null = null) {
  if (action.kind !== 'download' && action.kind !== 'playlist') deps?.prime()
  if (trackId !== null && action.kind !== 'playlist') {
    await perform(await api.get<Track>(`/api/tracks/${String(trackId)}`), action)
    return
  }
  const job = await api.post<Job>('/api/downloads', {
    youtube_id: song.youtube_id,
    hint: {
      title: song.title,
      artists: song.artists,
      album: song.album,
      duration_s: song.duration_s,
      thumbnail: song.thumbnail,
      kind: ['official', 'clip', 'remix', 'live', 'other'].includes(song.kind) ? song.kind : null,
    },
    ...(action.kind === 'playlist' ? { playlist_id: action.playlistId } : {}),
  })
  if (job.track_id !== null && job.status !== 'error') {
    // Déjà là (doublon) : action immédiate (la playlist l'a déjà reçu côté serveur).
    await perform(await api.get<Track>(`/api/tracks/${String(job.track_id)}`), action)
    return
  }
  setPending(song.youtube_id, { jobId: job.id, action, progress: job.progress, title: song.title })
  if (action.kind === 'download')
    toast.info(t(`Téléchargement de « ${song.title} »`, `Downloading “${song.title}”`))
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void poll(), 600)
}

export interface RemoteTarget {
  song: RemoteSong
  /** Déjà dans la bibliothèque : actions immédiates, pas de téléchargement. */
  trackId: number | null
}

/** Lance une action sur un son distant, avec un message clair en cas d'échec. */
export function remote(target: RemoteTarget, action: RemoteAction) {
  runRemote(target.song, action, target.trackId).catch((error: unknown) => {
    toast.error(error instanceof Error ? error.message : t('Action impossible', 'Action failed'))
  })
}
