import { useEffect } from 'react'

import { accentFromImage, FALLBACK_ACCENT, toCss } from '@/lib/color'
import { currentTrack, usePlayer } from '@/stores/player'

/** Applique la couleur d'ambiance de la pochette en cours aux variables CSS globales. */
export function useAccentFromCover() {
  const cover = usePlayer((s) => currentTrack(s)?.cover_small_url ?? currentTrack(s)?.cover_url ?? null)
  useEffect(() => {
    let cancelled = false
    const apply = (accent: typeof FALLBACK_ACCENT) => {
      if (cancelled) return
      const root = document.documentElement.style
      root.setProperty('--color-accent', toCss(accent))
      root.setProperty('--color-ambient', toCss({ ...accent, l: 0.42 }, 0.55))
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', toCss({ ...accent, l: 0.16 }))
    }
    if (!cover) {
      apply(FALLBACK_ACCENT)
      return
    }
    accentFromImage(cover)
      .then(apply)
      .catch(() => {
        apply(FALLBACK_ACCENT)
      })
    return () => {
      cancelled = true
    }
  }, [cover])
}
