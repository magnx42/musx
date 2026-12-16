/**
 * Égaliseur (D-063) : propre à l'appareil, jamais synchronisé. La voiture n'a pas à sonner
 * comme le casque du PC.
 */
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import { EQ_PRESETS, FLAT, sanitizeGains, withGain, type EqGains } from '@/audio/equalizer'

interface EqualizerState {
  gains: EqGains
  setGain: (band: number, db: number) => void
  applyPreset: (id: string) => void
  reset: () => void
}

export const useEqualizer = create<EqualizerState>()(
  persist(
    (set, get) => ({
      gains: [...FLAT],
      setGain: (band, db) => {
        set({ gains: withGain(get().gains, band, db) })
      },
      applyPreset: (id) => {
        const preset = EQ_PRESETS.find((p) => p.id === id)
        if (preset) set({ gains: [...preset.gains] })
      },
      reset: () => {
        set({ gains: [...FLAT] })
      },
    }),
    {
      name: 'musix-equalizer',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ gains: s.gains }),
      merge: (persisted, current) => ({
        ...current,
        gains: sanitizeGains((persisted as { gains?: unknown } | undefined)?.gains),
      }),
    },
  ),
)
