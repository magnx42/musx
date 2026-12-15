import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import type { SearchResult } from '@/lib/types'

/** Les N derniers éléments lancés ou ouverts depuis la recherche (pas un historique infini). */
export const SEARCH_HISTORY_MAX = 20

export type SearchHistoryEntry =
  | { kind: 'song'; key: string; result: SearchResult }
  | { kind: 'artist'; key: string; name: string; photoUrl: string | null }

/** Ajoute en tête ; un élément déjà présent remonte au lieu d'apparaître deux fois. */
export function pushEntry(
  entries: SearchHistoryEntry[],
  entry: SearchHistoryEntry,
  max = SEARCH_HISTORY_MAX,
): SearchHistoryEntry[] {
  return [entry, ...entries.filter((e) => e.key !== entry.key)].slice(0, max)
}

export const songEntry = (result: SearchResult): SearchHistoryEntry => ({
  kind: 'song',
  key: `song:${result.youtube_id}`,
  result,
})

export const artistEntry = (name: string, photoUrl: string | null = null): SearchHistoryEntry => ({
  kind: 'artist',
  key: `artist:${name.toLocaleLowerCase()}`,
  name,
  photoUrl,
})

interface SearchHistoryState {
  entries: SearchHistoryEntry[]
  add: (entry: SearchHistoryEntry) => void
  remove: (key: string) => void
  clear: () => void
}

/** Historique de recherche, gardé sur l'appareil (comme dans les apps de musique). */
export const useSearchHistory = create<SearchHistoryState>()(
  persist(
    (set, get) => ({
      entries: [],
      add: (entry) => {
        const current = get().entries
        // Artiste déjà là avec sa photo : on ne la perd pas en le rouvrant depuis un lien sans photo.
        const previous = current.find((e) => e.key === entry.key)
        const merged =
          entry.kind === 'artist' && previous?.kind === 'artist' && !entry.photoUrl
            ? { ...entry, photoUrl: previous.photoUrl }
            : entry
        set({ entries: pushEntry(current, merged) })
      },
      remove: (key) => {
        set({ entries: get().entries.filter((e) => e.key !== key) })
      },
      clear: () => {
        set({ entries: [] })
      },
    }),
    { name: 'musix-search-history', version: 1 },
  ),
)
