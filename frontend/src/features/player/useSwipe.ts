import { useRef, useState, type MouseEvent, type PointerEvent } from 'react'

export interface SwipeHandlers {
  onLeft?: () => void
  onRight?: () => void
  onDown?: () => void
  /**
   * Carrousel : largeur d'une « diapositive » (px). Un glissé validé finit sa course jusqu'au
   * voisin AVANT de lancer l'action, puis se recale sans animation : le morceau qui arrive à
   * l'écran est celui qu'on voyait glisser.
   */
  slideWidth?: () => number
  /** Pas de voisin dans ce sens : l'élément résiste et revient (pas d'action). */
  canLeft?: boolean
  canRight?: boolean
}

/** Distance (px) à partir de laquelle un glissé est validé. */
const THRESHOLD = 60
/** Un glissé rapide (« flick ») valide avec moins de distance. */
const FLICK_VELOCITY = 0.5 // px/ms
const FLICK_MIN = 25
/** Durée de fin de course du carrousel (alignée sur la transition CSS des composants). */
export const SETTLE_MS = 220
/** Résistance quand il n'y a rien dans ce sens. */
const RESISTANCE = 0.25

type Phase = 'idle' | 'drag' | 'settle' | 'jump'

/**
 * Geste de balayage tactile (et souris). L'élément suit le doigt pendant le geste ; au
 * relâchement, il revient en place si le geste est trop court. Le sens dominant (horizontal ou
 * vertical) est décidé dès les premiers pixels, pour ne pas voler le défilement de la page.
 */
export function useSwipe({
  onLeft,
  onRight,
  onDown,
  slideWidth,
  canLeft = true,
  canRight = true,
}: SwipeHandlers) {
  const start = useRef<{ x: number; y: number; t: number; id: number } | null>(null)
  const axis = useRef<'x' | 'y' | null>(null)
  /** Un glissé a eu lieu : le clic qui suit (relâchement sur un bouton) est ignoré. */
  const swiped = useRef(false)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [phase, setPhase] = useState<Phase>('idle')

  function reset() {
    start.current = null
    axis.current = null
    setPhase('idle')
    setOffset({ x: 0, y: 0 })
  }

  /** Fin de course jusqu'au voisin, action, puis recalage instantané à 0. */
  function settle(direction: -1 | 1, action: () => void, width: number) {
    start.current = null
    axis.current = null
    setPhase('settle')
    setOffset({ x: direction * width, y: 0 })
    window.setTimeout(() => {
      action()
      setPhase('jump') // pas de transition : le nouveau morceau est déjà au centre
      setOffset({ x: 0, y: 0 })
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setPhase('idle')
        })
      })
    }, SETTLE_MS)
  }

  return {
    offset,
    /** Le doigt pilote la position : pas de transition CSS. */
    dragging: phase === 'drag' || phase === 'jump',
    bind: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (phase === 'settle') return
        if (e.pointerType === 'mouse' && e.button !== 0) return
        // Un geste qui commence sur un curseur appartient au curseur. Sur un bouton, le geste
        // est permis : un simple tap reste un clic, un vrai glissé annule le clic (voir plus bas).
        if ((e.target as HTMLElement).closest('input, [data-no-swipe]')) return
        swiped.current = false
        start.current = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId }
        axis.current = null
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const s = start.current
        if (!s || s.id !== e.pointerId) return
        const dx = e.clientX - s.x
        const dy = e.clientY - s.y
        if (axis.current === null) {
          if (Math.hypot(dx, dy) < 8) return
          axis.current = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
          // Vers le haut ou sans action verticale : on laisse la page défiler.
          if (axis.current === 'y' && (!onDown || dy < 0)) {
            start.current = null
            return
          }
          e.currentTarget.setPointerCapture(e.pointerId)
          swiped.current = true
          setPhase('drag')
        }
        if (axis.current === 'x') {
          const blocked = (dx < 0 && !canLeft) || (dx > 0 && !canRight)
          setOffset({ x: blocked ? dx * RESISTANCE : dx, y: 0 })
        } else {
          setOffset({ x: 0, y: Math.max(0, dy) })
        }
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => {
        const s = start.current
        if (!s || s.id !== e.pointerId || axis.current === null) {
          reset()
          return
        }
        const dx = e.clientX - s.x
        const dy = e.clientY - s.y
        const elapsed = Math.max(1, performance.now() - s.t)
        const distance = axis.current === 'x' ? Math.abs(dx) : dy
        const valid = distance > THRESHOLD || (distance > FLICK_MIN && distance / elapsed > FLICK_VELOCITY)
        const direction = axis.current
        if (valid && direction === 'x') {
          const left = dx < 0
          const action = left ? (canLeft ? onLeft : undefined) : canRight ? onRight : undefined
          const width = slideWidth?.() ?? 0
          if (action && width > 0) {
            settle(left ? -1 : 1, action, width)
            return
          }
          reset()
          action?.()
          return
        }
        reset()
        if (valid && direction === 'y' && dy > 0) onDown?.()
      },
      onPointerCancel: () => {
        reset()
      },
      onClickCapture: (e: MouseEvent<HTMLElement>) => {
        if (swiped.current) {
          e.preventDefault()
          e.stopPropagation()
          swiped.current = false
        }
      },
      style: { touchAction: onDown ? 'none' : 'pan-y' } as const,
    },
  }
}
