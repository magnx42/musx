import { create } from 'zustand'
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware'

import { indexAfterMove, moveItem, shuffled, type RepeatMode } from '@/audio/queue'
import type { TransitionMode, TransitionSettings } from '@/audio/transition'
import type { Track } from '@/lib/types'

export interface QueueItem {
  uid: string
  track: Track
}

export interface PlayerSettings extends TransitionSettings {
  /** Réordonner la file pour mieux mixer (phase 4, désactivé par défaut). */
  reorderForMix: boolean
  /** Fin d'une playlist, d'un album… : continuer avec des sons du même style (D-052). Absent
   * des réglages enregistrés avant : activé. */
  autoplay?: boolean
  /** Même volume pour tous les morceaux (normalisation, D-067). Absent : activé. */
  normalize?: boolean
}

export interface PlayerState {
  queue: QueueItem[]
  index: number
  /** Ordre d'avant le shuffle, pour le restaurer. */
  unshuffled: QueueItem[] | null
  shuffle: boolean
  repeat: RepeatMode
  playing: boolean
  position: number
  volume: number
  muted: boolean
  settings: PlayerSettings
  fullscreen: boolean
  /**
   * D'où vient la file en cours (« playlist:3 », « favorites », « album:… ») : les boutons
   * lecture de cette source deviennent lecture/pause. Non persisté (null après rechargement).
   */
  context: string | null
  /** Horodatage du dernier changement « significatif » (synchro serveur). */
  savedAt: number

  setQueue: (tracks: Track[], startIndex: number, context?: string | null) => void
  /** Remplace la file telle quelle (sans mélanger) : écoute ensemble (D-037). */
  replaceQueue: (tracks: Track[], index: number, context: string | null) => void
  insertNext: (tracks: Track[]) => void
  /** Insère un morceau à la place de l'actuel (qui passe juste après) et le rend courant. */
  insertCurrent: (track: Track) => void
  append: (tracks: Track[]) => void
  removeAt: (index: number) => void
  move: (from: number, to: number) => void
  clearUpcoming: () => void
  setIndex: (index: number) => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  setPlaying: (playing: boolean) => void
  setPosition: (position: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  updateSettings: (patch: Partial<PlayerSettings>) => void
  setFullscreen: (open: boolean) => void
  hydrate: (snapshot: PersistedPlayer) => void
}

export type PersistedPlayer = Pick<
  PlayerState,
  | 'queue'
  | 'index'
  | 'unshuffled'
  | 'shuffle'
  | 'repeat'
  | 'position'
  | 'volume'
  | 'muted'
  | 'settings'
  | 'savedAt'
>

export const DEFAULT_SETTINGS: PlayerSettings = {
  mode: 'automix' satisfies TransitionMode,
  crossfadeSeconds: 6,
  maxTransitionSeconds: 12,
  reorderForMix: false,
  autoplay: true,
}

// Pas de crypto.randomUUID : il n'existe qu'en contexte sécurisé (HTTPS / localhost) et
// planterait sur http://<IP locale> (test sur téléphone en Wi-Fi). L'unicité locale suffit ici.
let uidCounter = 0
const uid = () =>
  `${Date.now().toString(36)}-${(uidCounter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`
const wrap = (tracks: Track[]): QueueItem[] => tracks.map((track) => ({ uid: uid(), track }))

// Sauvegarde locale. Chaque changement écrit toute la file en JSON, y compris l'avancée du curseur :
// négligeable sur un téléphone, pas sur une télé, qui espace ses écritures (D-070).
let persistInterval = 0
let pending: { name: string; value: StorageValue<PersistedPlayer> } | null = null
let persistTimer: number | undefined

function flushPersist() {
  window.clearTimeout(persistTimer)
  persistTimer = undefined
  if (pending) localStorage.setItem(pending.name, JSON.stringify(pending.value))
  pending = null
}

/** Délai minimal entre deux sauvegardes locales (0 : à chaque changement). */
export function setPersistInterval(ms: number) {
  persistInterval = ms
  if (ms === 0) flushPersist()
}

const playerStorage: PersistStorage<PersistedPlayer> = {
  getItem: (name) => {
    const raw = localStorage.getItem(name)
    return raw ? (JSON.parse(raw) as StorageValue<PersistedPlayer>) : null
  },
  setItem: (name, value) => {
    pending = { name, value }
    if (persistInterval === 0) flushPersist()
    else persistTimer ??= window.setTimeout(flushPersist, persistInterval)
  },
  removeItem: (name) => {
    pending = null
    localStorage.removeItem(name)
  },
}

export const usePlayer = create<PlayerState>()(
  persist(
    (set, get) => ({
      queue: [],
      index: -1,
      unshuffled: null,
      shuffle: false,
      repeat: 'off',
      playing: false,
      position: 0,
      volume: 1,
      muted: false,
      settings: DEFAULT_SETTINGS,
      fullscreen: false,
      context: null,
      savedAt: 0,

      replaceQueue: (tracks, index, context) => {
        set({ queue: wrap(tracks), unshuffled: null, shuffle: false, index, context, position: 0 })
      },
      setQueue: (tracks, startIndex, context = null) => {
        set({ context })
        const items = wrap(tracks)
        const { shuffle } = get()
        if (shuffle && items.length > 1) {
          // Le morceau choisi joue en premier, le reste est mélangé.
          const [chosen] = items.splice(startIndex, 1)
          const rest = shuffled(items)
          set({
            queue: chosen ? [chosen, ...rest] : rest,
            unshuffled: wrap(tracks),
            index: 0,
            position: 0,
            savedAt: Date.now(),
          })
          return
        }
        set({ queue: items, unshuffled: null, index: startIndex, position: 0, savedAt: Date.now() })
      },

      insertNext: (tracks) => {
        const { queue, index } = get()
        const at = index + 1
        set({ queue: [...queue.slice(0, at), ...wrap(tracks), ...queue.slice(at)], savedAt: Date.now() })
      },

      insertCurrent: (track) => {
        const { queue, index } = get()
        const at = Math.max(0, index)
        set({
          queue: [...queue.slice(0, at), ...wrap([track]), ...queue.slice(at)],
          index: at,
          savedAt: Date.now(),
        })
      },

      append: (tracks) => {
        set({ queue: [...get().queue, ...wrap(tracks)], savedAt: Date.now() })
      },

      removeAt: (removed) => {
        const { queue, index } = get()
        if (removed === index) return // le morceau en cours ne se retire pas de la file
        set({
          queue: queue.filter((_, i) => i !== removed),
          index: removed < index ? index - 1 : index,
          savedAt: Date.now(),
        })
      },

      move: (from, to) => {
        const { queue, index } = get()
        set({ queue: moveItem(queue, from, to), index: indexAfterMove(index, from, to), savedAt: Date.now() })
      },

      clearUpcoming: () => {
        const { queue, index } = get()
        set({ queue: queue.slice(0, index + 1), savedAt: Date.now() })
      },

      setIndex: (index) => {
        set({ index, position: 0, savedAt: Date.now() })
      },

      toggleShuffle: () => {
        const { shuffle, queue, index, unshuffled } = get()
        const current = queue[index]
        if (!shuffle) {
          // Seuls les morceaux à venir sont mélangés ; l'historique et le morceau en cours restent.
          const upcoming = shuffled(queue.slice(index + 1))
          set({
            shuffle: true,
            unshuffled: queue,
            queue: [...queue.slice(0, index + 1), ...upcoming],
            savedAt: Date.now(),
          })
          return
        }
        const original = unshuffled ?? queue
        const newIndex = current ? original.findIndex((i) => i.uid === current.uid) : -1
        set({
          shuffle: false,
          unshuffled: null,
          queue: newIndex === -1 ? queue : original,
          index: newIndex === -1 ? index : newIndex,
          savedAt: Date.now(),
        })
      },

      cycleRepeat: () => {
        const order: RepeatMode[] = ['off', 'all', 'one']
        const next = order[(order.indexOf(get().repeat) + 1) % order.length] ?? 'off'
        set({ repeat: next, savedAt: Date.now() })
      },

      setPlaying: (playing) => {
        set({ playing })
      },
      setPosition: (position) => {
        set({ position })
      },
      setVolume: (volume) => {
        set({ volume: Math.max(0, Math.min(1, volume)), muted: false })
      },
      toggleMute: () => {
        set({ muted: !get().muted })
      },
      updateSettings: (patch) => {
        set({ settings: { ...get().settings, ...patch }, savedAt: Date.now() })
      },
      setFullscreen: (open) => {
        set({ fullscreen: open })
      },
      hydrate: (snapshot) => {
        set({ ...snapshot, playing: false })
      },
    }),
    {
      name: 'musix-player',
      version: 1,
      storage: playerStorage,
      partialize: (s): PersistedPlayer => ({
        queue: s.queue,
        index: s.index,
        unshuffled: s.unshuffled,
        shuffle: s.shuffle,
        repeat: s.repeat,
        position: s.position,
        volume: s.volume,
        muted: s.muted,
        settings: s.settings,
        savedAt: s.savedAt,
      }),
    },
  ),
)

export function currentTrack(state: Pick<PlayerState, 'queue' | 'index'>): Track | null {
  return state.queue[state.index]?.track ?? null
}
