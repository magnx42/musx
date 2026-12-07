import { useRef, type MouseEvent, type PointerEvent } from 'react'

/** Durée d'appui avant d'ouvrir le menu (proche du réglage iOS). */
const LONG_PRESS_MS = 450
/** Au-delà, le doigt défile ou glisse : ce n'est plus un appui long. */
const MOVE_TOLERANCE_PX = 10

/**
 * Appui long (tactile) et clic droit (souris) → `onLongPress` (menu d'actions). Le clic qui suit
 * un appui long est avalé : on ouvre le menu sans lancer la lecture. Vibration brève si le
 * téléphone la permet (pas sur iOS Safari, sans effet là-bas).
 */
export function useLongPress(onLongPress: (() => void) | undefined) {
  const timer = useRef<number | undefined>(undefined)
  /** Point de départ et identifiant du doigt qui appuie : seuls ses événements comptent. */
  const start = useRef<{ x: number; y: number; id: number } | null>(null)
  const fired = useRef(false)

  const target = useRef<HTMLElement | null>(null)

  const cancel = () => {
    window.clearTimeout(timer.current)
    start.current = null
    // L'élément enfoncé revient en place (transition CSS de [data-pressing]).
    delete target.current?.dataset.pressing
  }

  if (!onLongPress) return {}
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      fired.current = false
      if (e.pointerType === 'mouse') return // souris : clic droit (contextmenu)
      start.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
      const el = e.currentTarget
      target.current = el
      el.dataset.pressing = ''
      timer.current = window.setTimeout(() => {
        fired.current = true
        start.current = null
        // Enfoncé → rebond : le menu « sort » de l'élément.
        delete el.dataset.pressing
        el.dataset.popped = ''
        window.setTimeout(() => {
          delete el.dataset.popped
        }, 340)
        if ('vibrate' in navigator) navigator.vibrate(12) // absent sur iOS Safari
        onLongPress()
      }, LONG_PRESS_MS)
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const s = start.current
      if (s?.id === e.pointerId && Math.hypot(e.clientX - s.x, e.clientY - s.y) > MOVE_TOLERANCE_PX) cancel()
    },
    // Un autre pointeur ne compte pas : le toucher qui vient d'ouvrir un panneau (lecteur plein
    // écran) « quitte » encore les éléments qui glissent sous lui et annulait l'appui en cours.
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (start.current?.id === e.pointerId) cancel()
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      if (start.current?.id === e.pointerId) cancel()
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      if (start.current?.id === e.pointerId) cancel()
    },
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      e.preventDefault()
      // Tactile : le minuteur a déjà ouvert le menu ; souris : clic droit.
      if (!fired.current) onLongPress()
    },
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (fired.current) {
        e.preventDefault()
        e.stopPropagation()
        fired.current = false
      }
    },
  }
}

/**
 * Combine deux jeux de gestionnaires d'événements sur un même élément (ex. glisser + appui long
 * sur la pochette) : chaque événement appelle les deux, dans l'ordre.
 */
export function mergeHandlers<T extends object>(first: T, second: object): T {
  const merged = { ...first } as Record<string, unknown>
  for (const [key, handler] of Object.entries(second)) {
    const previous = merged[key]
    merged[key] =
      typeof previous === 'function' && typeof handler === 'function'
        ? (event: unknown) => {
            ;(previous as (e: unknown) => void)(event)
            ;(handler as (e: unknown) => void)(event)
          }
        : handler
  }
  return merged as T
}
