import { create } from 'zustand'

/** Mode debug mix (caché) : Maj+D sur desktop, appui long sur « En lecture » en plein écran. */
export const useDebugMix = create<{ open: boolean; toggle: () => void }>((set, get) => ({
  open: false,
  toggle: () => {
    set({ open: !get().open })
  },
}))
