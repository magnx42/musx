import { describe, expect, it } from 'vitest'

import {
  BOOST_MAX_DB,
  EQ_PRESETS,
  FLAT,
  isFlat,
  matchPreset,
  preampDb,
  sanitizeBoost,
  sanitizeGains,
  withGain,
} from './equalizer'

describe('égaliseur', () => {
  it('reconnaît un préréglage, sinon « personnalisé »', () => {
    expect(matchPreset(FLAT)?.id).toBe('flat')
    const car = EQ_PRESETS.find((p) => p.id === 'car')
    expect(car && matchPreset([...car.gains])?.id).toBe('car')
    expect(matchPreset([1, 0, 0, 0, 0])).toBeNull()
  })

  it('borne les gains à ±12 dB, au décibel près', () => {
    expect(withGain(FLAT, 0, 20)).toEqual([12, 0, 0, 0, 0])
    expect(withGain(FLAT, 4, -3.4)).toEqual([0, 0, 0, 0, -3])
  })

  it('compense la plus forte bande montée (jamais de pompage du limiteur)', () => {
    expect(preampDb([6, 3, 0, 0, 0])).toBe(-6)
    expect(preampDb([-4, -2, 0, 0, 0])).toBe(-0)
    expect(isFlat(FLAT)).toBe(true)
  })

  it('relit un réglage enregistré abîmé comme plat', () => {
    expect(sanitizeGains(undefined)).toEqual(FLAT)
    expect(sanitizeGains([1, 2])).toEqual(FLAT)
    expect(sanitizeGains([1, 'x', 99, Number.NaN, -40])).toEqual([1, 0, 12, 0, -12])
  })

  it('chaque préréglage a 5 bandes dans les bornes', () => {
    for (const preset of EQ_PRESETS) {
      expect(preset.gains).toHaveLength(5)
      expect(preset.gains.every((g) => g >= -12 && g <= 12)).toBe(true)
    }
    expect(new Set(EQ_PRESETS.map((p) => p.gains.join())).size).toBe(EQ_PRESETS.length)
  })
})

describe('booster de volume', () => {
  it('reste entre 0 et +12 dB, par pas de 1 dB', () => {
    expect(sanitizeBoost(6)).toBe(6)
    expect(sanitizeBoost(4.6)).toBe(5)
    expect(sanitizeBoost(40)).toBe(BOOST_MAX_DB)
    expect(sanitizeBoost(-3)).toBe(0)
    expect(sanitizeBoost('6')).toBe(0)
    expect(sanitizeBoost(Number.NaN)).toBe(0)
    expect(sanitizeBoost(undefined)).toBe(0)
  })
})
