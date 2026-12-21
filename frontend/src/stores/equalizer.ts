/**
 * Égaliseur (D-063) : propre à l'appareil, jamais synchronisé. La voiture n'a pas à sonner
 * comme le casque du PC.
 */
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import { EQ_PRESETS, FLAT, sanitizeBoost, sanitizeGains, withGain, type EqGains } from '@/audio/equalizer'

interface EqualizerState {
  gains: EqGains
  /** Booster de volume en dB (0 à 12), propre à l'appareil comme l'égaliseur (D-068). */
  boostDb: number
  setBoost: (db: number) => void
  setGain: (band: number, db: number) => void
  applyPreset: (id: string) => void
  reset: () => void
}

export const useEqualizer = create<EqualizerState>()(
  persist(
    (set, get) => ({
      gains: [...FLAT],
      boostDb: 0,
      setBoost: (db) => {
        set({ boostDb: sanitizeBoost(db) })
      },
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
      partialize: (s) => ({ gains: s.gains, boostDb: s.boostDb }),
      merge: (persisted, current) => ({
        ...current,
        gains: sanitizeGains((persisted as { gains?: unknown } | undefined)?.gains),
        boostDb: sanitizeBoost((persisted as { boostDb?: unknown } | undefined)?.boostDb),
      }),
    },
  ),
)
