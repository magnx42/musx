import { describe, expect, it } from 'vitest'

import {
  BELOW_MAX_RATE,
  BLINK_SLOW_LATENCY_S,
  chooseSide,
  clampToSide,
  detectEngine,
  profileFor,
} from './stretch'

const UA = {
  chromeMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  chromeIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  firefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
}

describe('detectEngine', () => {
  it('Chromium (Chrome, Edge) = blink', () => {
    expect(detectEngine(UA.chromeMac)).toBe('blink')
    expect(detectEngine(UA.edge)).toBe('blink')
  })

  it('Safari et TOUT navigateur iOS (Chrome compris) = webkit', () => {
    expect(detectEngine(UA.safariMac)).toBe('webkit')
    expect(detectEngine(UA.iphone)).toBe('webkit')
    expect(detectEngine(UA.chromeIphone)).toBe('webkit')
  })

  it('iPad en mode bureau (« Macintosh » tactile) = webkit', () => {
    expect(detectEngine(UA.safariMac, 5)).toBe('webkit')
  })

  it('Firefox = other', () => {
    expect(detectEngine(UA.firefox)).toBe('other')
  })
})

describe('latence du time-stretch (mesurée, D-047)', () => {
  it('vitesse 1 : aucune (pas d’étirement), quel que soit le moteur', () => {
    for (const engine of ['blink', 'webkit', 'other'] as const) expect(profileFor(engine).latency(1)).toBe(0)
  })

  it('Chromium : son en avance au ralenti, à l’heure en accéléré', () => {
    const blink = profileFor('blink')
    expect(blink.latency(0.95)).toBe(BLINK_SLOW_LATENCY_S)
    expect(blink.latency(0.999)).toBe(BLINK_SLOW_LATENCY_S)
    expect(blink.latency(1.05)).toBe(0)
    expect(blink.continuousRate).toBe(true)
  })

  it('WebKit : son en retard (~63 ms), davantage au-delà de ±4 % ; vitesse figée', () => {
    const webkit = profileFor('webkit')
    expect(webkit.latency(0.98)).toBeCloseTo(0.062, 2)
    expect(webkit.latency(1.02)).toBeCloseTo(0.063, 2)
    expect(webkit.latency(0.92)).toBeCloseTo(0.086, 3)
    expect(webkit.latency(1.08)).toBeCloseTo(0.131, 3)
    expect(webkit.latency(1.5)).toBeCloseTo(0.131, 3) // borné
    expect(webkit.continuousRate).toBe(false)
  })
})

describe('côté de 1 pour la correction de phase (Chromium)', () => {
  it('tempo nettement plus lent / plus rapide : ce côté-là', () => {
    expect(chooseSide(0.94, -0.03)).toBe('below')
    expect(chooseSide(1.05, 0.03)).toBe('above')
  })

  it('tempo proche de 1 : le côté qui rattrape l’écart de départ', () => {
    expect(chooseSide(1.002, 0.02)).toBe('below') // B en avance : ralentir
    expect(chooseSide(0.998, -0.02)).toBe('above') // B en retard : accélérer
  })

  it('la vitesse ne franchit jamais 1', () => {
    expect(clampToSide(1.01, 'below')).toBe(BELOW_MAX_RATE)
    expect(clampToSide(0.97, 'below')).toBe(0.97)
    expect(clampToSide(0.99, 'above')).toBe(1)
    expect(clampToSide(1.02, 'above')).toBe(1.02)
  })
})
