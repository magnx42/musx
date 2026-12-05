import { describe, expect, it } from 'vitest'

import type { Track } from '@/lib/types'

import {
  beatIndexAt,
  expectedBPosition,
  gridRate,
  nextBarAfter,
  localPlan,
  median,
  phaseCorrectedRate,
  PHASE_CORRECTION_LIMIT,
  planAfterSeek,
  scheduleAutomation,
  timeAtBeat,
  type MixPlan,
  type ParamLike,
} from './mixplan'

class FakeParam implements ParamLike {
  value = 0
  calls: string[] = []
  setValueAtTime(v: number, t: number) {
    this.calls.push(`set ${String(v)}@${t.toFixed(2)}`)
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.calls.push(`lin ${String(v)}@${t.toFixed(2)}`)
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.calls.push(`exp ${String(v)}@${t.toFixed(2)}`)
  }
  setValueCurveAtTime(values: Float32Array, t: number, d: number) {
    this.calls.push(
      `curve ${(values[0] ?? 0).toFixed(2)}→${(values[values.length - 1] ?? 0).toFixed(2)}@${t.toFixed(2)}+${d.toFixed(2)}`,
    )
  }
  cancelScheduledValues(t: number) {
    this.calls.push(`cancel@${t.toFixed(2)}`)
  }
}

describe('scheduleAutomation', () => {
  it('rampes linéaires datées depuis T0', () => {
    const p = new FakeParam()
    scheduleAutomation(
      p,
      {
        param: 'low',
        points: [
          [0, 0],
          [4.99, 0],
          [5.1, -26],
        ],
        curve: 'linear',
      },
      100,
    )
    expect(p.calls).toEqual(['cancel@100.00', 'set 0@100.00', 'lin 0@104.99', 'lin -26@105.10'])
  })

  it('courbe equal-power entre deux valeurs', () => {
    const p = new FakeParam()
    scheduleAutomation(
      p,
      {
        param: 'gain',
        points: [
          [2, 1],
          [10, 0],
        ],
        curve: 'equal_power_out',
      },
      0,
    )
    expect(p.calls).toEqual(['cancel@2.00', 'set 1@2.00', 'curve 1.00→0.00@2.00+8.00'])
  })

  it('exponentielle jamais vers zéro (interdit par Web Audio)', () => {
    const p = new FakeParam()
    scheduleAutomation(
      p,
      {
        param: 'highpass',
        points: [
          [0, 20],
          [8, 0],
        ],
        curve: 'exponential',
      },
      0,
    )
    expect(p.calls.at(-1)).toBe('exp 0.0001@8.00')
  })
})

describe('correction de phase', () => {
  it('B en avance → ralentit, en retard → accélère, borné à ±3 %', () => {
    expect(phaseCorrectedRate(1, 0.02)).toBeCloseTo(0.98)
    expect(phaseCorrectedRate(1, -0.01)).toBeCloseTo(1.01)
    expect(phaseCorrectedRate(1.03, 0.5)).toBeCloseTo(1.03 * (1 - PHASE_CORRECTION_LIMIT))
    expect(phaseCorrectedRate(0.97, 0)).toBeCloseTo(0.97)
  })

  it('médiane robuste à une lecture aberrante', () => {
    expect(median([0.01, 0.012, 0.5, 0.011, 0.009])).toBeCloseTo(0.011)
    expect(median([])).toBe(0)
  })
})

describe('localPlan', () => {
  const track = (duration: number, end: number | null = null): Track =>
    ({ duration_s: duration, trim_start_s: 0, trim_end_s: end }) as Track

  it('crossfade : gains equal-power, sans beatmatch', () => {
    const plan = localPlan(track(200, 198), track(180), {
      mode: 'crossfade',
      crossfadeSeconds: 6,
      maxTransitionSeconds: 12,
    })
    expect(plan).toMatchObject({
      type: 'equal_power',
      beatmatch: false,
      tempo_ratio: 1,
      a_start: 192,
      duration: 6,
    })
    expect(plan.automation_a[0]?.curve).toBe('equal_power_out')
  })

  it('gapless : B démarre à la fin utile de A', () => {
    const plan = localPlan(track(200, 197.5), track(180), {
      mode: 'gapless',
      crossfadeSeconds: 6,
      maxTransitionSeconds: 12,
    })
    expect(plan.type).toBe('gapless')
    expect(plan.a_start).toBe(197.5)
  })
})

describe('position attendue de B sur la grille', () => {
  const base = { a_start: 10, b_start: 2, tempo_ratio: 1 } as MixPlan

  it('index de beat fractionnaire et inverse', () => {
    const beats = [0, 0.5, 1, 1.5]
    expect(beatIndexAt(beats, 0.75)).toBeCloseTo(1.5)
    expect(timeAtBeat(beats, 1.5)).toBeCloseTo(0.75)
    expect(beatIndexAt(beats, 2)).toBeCloseTo(4) // extrapolation
  })

  it('A accélère (batteur live) : B suit beat par beat', () => {
    // A : beats de 0.5 s puis 0.45 s à partir de 12 s ; B : beats réguliers de 0.5 s.
    const aBeats = [10, 10.5, 11, 11.5, 12, 12.45, 12.9, 13.35]
    const bBeats = [2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5]
    const plan = { ...base, a_beats: aBeats, b_beats: bBeats, beat_multiple: 1 }
    expect(expectedBPosition(plan, 12.9)).toBeCloseTo(5) // 6e beat de A ↔ 6e beat de B
    // Un rapport constant aurait donné 4.9 : 100 ms d'erreur.
    expect(base.b_start + (12.9 - base.a_start)).toBeCloseTo(4.9)
  })

  it('demi-tempo : un beat de B pour deux beats de A', () => {
    const aBeats = [10, 10.25, 10.5, 10.75, 11]
    const bBeats = [2, 2.5, 3]
    const plan = { ...base, a_beats: aBeats, b_beats: bBeats, beat_multiple: 2 }
    expect(expectedBPosition(plan, 10.5)).toBeCloseTo(2.5)
  })

  it('sans grille : rapport constant', () => {
    expect(expectedBPosition({ ...base, tempo_ratio: 1.03 }, 12)).toBeCloseTo(2 + 1.03 * 2)
  })
})

describe('vitesse de base imposée par les grilles', () => {
  const base = { a_start: 10, b_start: 2, tempo_ratio: 0.993, beat_multiple: 1 } as MixPlan
  const grid = (start: number, period: number, n = 24) =>
    Array.from({ length: n }, (_, i) => start + i * period)

  it('intro de B plus lente que son tempo moyen (« Back in Black ») : la pente des grilles', () => {
    // A : 0.642 s par beat ; B : 0.662 s (90,6 BPM) au lieu de 0.638 (94,1) en moyenne.
    const plan = { ...base, a_beats: grid(8, 0.642), b_beats: grid(0.5, 0.662) }
    expect(gridRate(plan, 12)).toBeCloseTo(0.662 / 0.642, 3) // 1,031, pas 0,993
  })

  it('demi-tempo : B avance d’un beat pour deux de A', () => {
    const plan = { ...base, beat_multiple: 2, a_beats: grid(8, 0.35), b_beats: grid(0.5, 0.66) }
    expect(gridRate(plan, 12)).toBeCloseTo(0.66 / (2 * 0.35), 3)
  })

  it('sans grille, ou grille aberrante : le rapport du plan', () => {
    expect(gridRate(base, 12)).toBe(0.993)
    const broken = { ...base, a_beats: grid(8, 0.5), b_beats: grid(0.5, 0.01) }
    expect(gridRate(broken, 12)).toBe(0.993)
  })
})

describe('automations quand A ne joue pas à sa vitesse d’origine (Safari)', () => {
  it('les temps du plan sont étirés de 1/ρ', () => {
    const p = new FakeParam()
    const automation = {
      param: 'gain',
      points: [
        [0, 1],
        [8, 0],
      ] as [number, number][],
      curve: 'equal_power_out' as const,
    }
    scheduleAutomation(p, automation, 100, 1 / 0.95)
    expect(p.calls).toEqual(['cancel@100.00', 'set 1@100.00', 'curve 1.00→0.00@100.00+8.42'])
  })
})

describe('planAfterSeek', () => {
  const base: MixPlan = {
    type: 'bass_swap',
    beatmatch: true,
    tempo_ratio: 1.02,
    tempo_return_bars: 8,
    a_start: 170,
    b_start: 4,
    duration: 15,
    bars: 8,
    bar_seconds: 1.9,
    harmonic: 'same',
    automation_a: [],
    automation_b: [],
    reasons: [],
  }

  it('laisse jouer le morceau et enchaîne sur ses dernières secondes (durée du crossfade)', () => {
    const plan = planAfterSeek(base, 180, 200, 6)
    expect(plan.a_start).toBeCloseTo(194)
    expect(plan.duration).toBeCloseTo(6)
    expect(plan.beatmatch).toBe(false)
    expect(plan.b_start).toBe(4) // par défaut : point d'entrée du plan
  })

  it('B peut repartir de son début (fondu simple)', () => {
    expect(planAfterSeek(base, 180, 200, 6, 0.4).b_start).toBe(0.4)
  })

  it('curseur à 3 s de la fin : le fondu part tout de suite et dure ce qui reste', () => {
    const plan = planAfterSeek(base, 197, 200, 6)
    expect(plan.a_start).toBeCloseTo(197)
    expect(plan.duration).toBeCloseTo(3)
  })

  it('curseur dans la toute dernière seconde : fondu immédiat, court', () => {
    const plan = planAfterSeek(base, 199.8, 200, 6)
    expect(plan.a_start).toBeCloseTo(199.8)
    expect(plan.duration).toBeCloseTo(0.3)
  })
})

describe('repli en echo out (Safari)', () => {
  it('coupe sur la prochaine mesure de A, au moins un temps plus tard', () => {
    // T0 = 100, mesure de 2 s : à 101,2 s avec un temps (0,5 s) de marge → mesure de 102.
    expect(nextBarAfter(100, 2, 101.2, 0.5)).toBe(102)
    // À 101,7 s, 102 arrive trop tôt pour l'écho : mesure suivante.
    expect(nextBarAfter(100, 2, 101.7, 0.5)).toBe(104)
    // Encore dans la pré-lecture (avant T0) : jamais avant la première mesure du mix.
    expect(nextBarAfter(100, 2, 98.5, 0.5)).toBe(102)
  })
})
