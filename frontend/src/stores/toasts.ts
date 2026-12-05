import { reportToServer } from '@/lib/clientLog'
import { create } from 'zustand'

export type ToastTone = 'info' | 'success' | 'error'

export interface Toast {
  id: number
  message: string
  tone: ToastTone
}

interface ToastState {
  toasts: Toast[]
  push: (message: string, tone?: ToastTone) => void
  dismiss: (id: number) => void
}

let nextId = 1
const DURATION_MS = 4200

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push: (message, tone = 'info') => {
    const id = nextId++
    // Pas plus de 3 toasts à l'écran : discrets, jamais envahissants.
    set({ toasts: [...get().toasts.slice(-2), { id, message, tone }] })
    window.setTimeout(() => {
      get().dismiss(id)
    }, DURATION_MS)
  },
  dismiss: (id) => {
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  },
}))

export const toast = {
  info: (m: string) => {
    useToasts.getState().push(m, 'info')
  },
  success: (m: string) => {
    useToasts.getState().push(m, 'success')
  },
  error: (m: string) => {
    useToasts.getState().push(m, 'error')
    // Tout message d'erreur montré à l'utilisateur est aussi dans le journal du serveur.
    reportToServer('warning', m, { kind: 'message affiché' })
  },
}
