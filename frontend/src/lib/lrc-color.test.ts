import { describe, expect, it } from 'vitest'

import {
  clampAccent,
  contrastWithWhite,
  dominantColor,
  FALLBACK_ACCENT,
  MIN_CONTRAST,
  rgbToOklch,
} from './color'
import { activeLine, parseLrc } from './lrc'

describe('parseLrc', () => {
  it('lit les horodatages, y compris multiples et sans centièmes', () => {
    const lines = parseLrc('[ar:X]\n[00:02.74]Tutuss bay\n[00:10][01:20.5]Refrain\n\nTexte sans temps')
    expect(lines).toEqual([
      { time: 2.74, text: 'Tutuss bay' },
      { time: 10, text: 'Refrain' },
      { time: 80.5, text: 'Refrain' },
    ])
  })

  it('ligne active par recherche dichotomique', () => {
    const lines = parseLrc('[00:01.00]a\n[00:05.00]b\n[00:09.00]c')
    expect(activeLine(lines, 0.5)).toBe(-1)
    expect(activeLine(lines, 1)).toBe(0)
    expect(activeLine(lines, 7)).toBe(1)
    expect(activeLine(lines, 99)).toBe(2)
  })
})

describe('couleur d’accent', () => {
  it('le magenta de la palette se convertit correctement', () => {
    const c = rgbToOklch(0xc7, 0x24, 0xb1)
    expect(c.l).toBeCloseTo(0.581, 2)
    expect(c.h).toBeCloseTo(334.7, 0)
  })

  it('texte blanc lisible (AA) sur l’accent, quelle que soit la teinte', () => {
    for (let h = 0; h < 360; h += 15) {
      for (const l of [0.3, 0.6, 0.95]) {
        const accent = clampAccent({ l, c: 0.25, h })
        expect(contrastWithWhite(accent)).toBeGreaterThanOrEqual(MIN_CONTRAST)
      }
    }
  })

  it('pochette grise : accent par défaut', () => {
    const grey = new Uint8ClampedArray([120, 120, 120, 255, 30, 30, 30, 255])
    expect(clampAccent(dominantColor(grey))).toEqual(FALLBACK_ACCENT)
  })

  it('les pixels saturés dominent la moyenne', () => {
    const pixels = new Uint8ClampedArray([
      ...[10, 10, 10, 255],
      ...[10, 10, 10, 255],
      ...[10, 10, 10, 255],
      ...[220, 30, 60, 255],
    ])
    const hue = dominantColor(pixels).h
    expect(hue > 340 || hue < 30).toBe(true)
  })
})
