import { useEffect, useRef, useState } from 'react'

import type { Track } from '@/lib/types'

/** Taille du dessin : le flou efface tout détail, l'agrandissement à l'écran ne se voit pas. */
const WIDTH = 320
const HEIGHT = 180

/**
 * Fond de la télé (D-070) : même ambiance que `AmbientCover` (deux halos de la pochette, lueurs,
 * vignettage), mais dessinée **une seule fois** par morceau dans une petite image. Les halos animés
 * et leurs modes de fusion redessinaient tout l'écran à chaque image : 4 à 6 images par seconde.
 */
export function TvBackdrop({ track }: { track: Track }) {
  const cover = track.cover_small_url ?? track.cover_url
  return (
    <div aria-hidden="true" className="absolute inset-0 overflow-hidden bg-[var(--color-night-950)]">
      {cover && <Halos key={cover} cover={cover} />}
      <div className="tv-glow absolute inset-0" />
    </div>
  )
}

function Halos({ cover }: { cover: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState(false)

  useEffect(() => {
    let cancelled = false
    const image = new Image()
    image.onload = () => {
      const context = canvas.current?.getContext('2d')
      if (cancelled || !context) return
      context.clearRect(0, 0, WIDTH, HEIGHT)
      context.filter = 'blur(16px) saturate(1.8)'
      // Haut gauche, puis bas droite : la position moyenne des halos animés.
      context.globalAlpha = 0.65
      context.drawImage(image, -99, -98, 268, 268)
      context.globalAlpha = 0.55
      context.drawImage(image, 178, 31, 240, 240)
      setDrawn(true)
    }
    image.src = cover
    return () => {
      cancelled = true
    }
  }, [cover])

  return (
    <canvas
      ref={canvas}
      width={WIDTH}
      height={HEIGHT}
      className={`absolute inset-0 size-full ${drawn ? 'ambient-in' : 'opacity-0'}`}
    />
  )
}
