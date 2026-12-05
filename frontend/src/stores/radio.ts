import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import type { Suggestion, Track } from '@/lib/types'

/**
 * Suggestions de la radio, affichées sous la file réelle (D-030). Une entrée devient un vrai
 * morceau de la file quand elle est prête ET en tête (l'ordre affiché est respecté).
 *
 * - idle : pas encore demandée (hors des 3 prochaines) ;
 * - downloading : téléchargement en cours (progress 0..1) ;
 * - downloaded : fichier là, analyse en cours (jouable, mais pas encore de plan automix) ;
 * - ready : téléchargé et analysé ;
 * - error : indisponible (retirée au tour suivant).
 */
export type RadioStatus = 'idle' | 'downloading' | 'downloaded' | 'ready' | 'error'

export interface RadioEntry {
  key: string
  suggestion: Suggestion
  status: RadioStatus
  progress: number
  jobId: number | null
  track: Track | null
  /** « Toucher » une suggestion : la jouer dès qu'elle est téléchargée. */
  playNow: boolean
}

interface RadioState {
  /** Source de la file que cette radio alimente (`radio:<id>`), null = pas de radio. */
  context: string | null
  entries: RadioEntry[]
  /** Identifiants YouTube déjà proposés : jamais reproposés dans cette radio. */
  seen: string[]
  /** Suite d'une playlist (D-052) : ses morceaux servent de graines (sinon : le morceau en cours). */
  seeds: number[]
  offline: boolean

  begin: (context: string, seen: string[], seeds?: number[]) => void
  end: () => void
  add: (suggestions: Suggestion[]) => void
  update: (key: string, patch: Partial<RadioEntry>) => void
  remove: (key: string) => void
  move: (from: number, to: number) => void
  toTop: (key: string) => void
  setOffline: (offline: boolean) => void
}

export const useRadio = create<RadioState>()(
  persist(
    (set, get) => ({
      context: null,
      entries: [],
      seen: [],
      seeds: [],
      offline: false,

      begin: (context, seen, seeds = []) => {
        set({ context, entries: [], seen, seeds, offline: false })
      },
      end: () => {
        set({ context: null, entries: [], seeds: [], offline: false })
      },
      add: (suggestions) => {
        const { entries, seen } = get()
        const known = new Set([...seen, ...entries.map((e) => e.key)])
        const fresh = suggestions.filter((s) => !known.has(s.youtube_id))
        set({
          entries: [
            ...entries,
            ...fresh.map((s): RadioEntry => ({
              key: s.youtube_id,
              suggestion: s,
              // Déjà dans la bibliothèque et analysée : prête sans téléchargement.
              status: s.track ? 'ready' : 'idle',
              progress: s.track ? 1 : 0,
              jobId: null,
              track: s.track,
              playNow: false,
            })),
          ],
          seen: [...seen, ...fresh.map((s) => s.youtube_id)].slice(-2000),
        })
      },
      update: (key, patch) => {
        set({ entries: get().entries.map((e) => (e.key === key ? { ...e, ...patch } : e)) })
      },
      remove: (key) => {
        set({ entries: get().entries.filter((e) => e.key !== key) })
      },
      move: (from, to) => {
        const entries = [...get().entries]
        const [moved] = entries.splice(from, 1)
        if (!moved) return
        entries.splice(to, 0, moved)
        set({ entries })
      },
      toTop: (key) => {
        const entries = get().entries
        const target = entries.find((e) => e.key === key)
        if (!target) return
        set({ entries: [target, ...entries.filter((e) => e.key !== key)] })
      },
      setOffline: (offline) => {
        set({ offline })
      },
    }),
    {
      name: 'musix-radio',
      version: 1,
      // Le « toucher pour jouer » ne survit pas à un rechargement (geste ponctuel).
      partialize: (s) => ({
        context: s.context,
        entries: s.entries.map((e) => ({ ...e, playNow: false })),
        seen: s.seen,
        seeds: s.seeds,
      }),
    },
  ),
)
