import { describe, expect, it } from 'vitest'

import { indexAfterMove, moveItem, nextIndex, previousAction, shuffled } from './queue'
import { equalPowerCurve, GAPLESS_FADE_S, planTransition, usefulEnd, type TimedTrack } from './transition'

const track = (duration: number, start = 0, end: number | null = null): TimedTrack => ({
  duration_s: duration,
  trim_start_s: start,
  trim_end_s: end,
})
const crossfade = { mode: 'crossfade' as const, crossfadeSeconds: 6, maxTransitionSeconds: 12 }

describe('planTransition', () => {
  it('gapless : B démarre là où le son de A s’arrête (silence de fin ignoré)', () => {
    const plan = planTransition(track(200, 0, 197.5), track(180, 1.2), { ...crossfade, mode: 'gapless' })
    expect(plan).toEqual({ startInA: 197.5, startInB: 1.2, fadeSeconds: GAPLESS_FADE_S })
  })

  it('crossfade : le fondu se termine à la fin utile de A', () => {
    const plan = planTransition(track(200, 0, 198), track(180), crossfade)
    expect(plan.fadeSeconds).toBe(6)
    expect(plan.startInA).toBe(192)
  })

  it('crossfade plafonné par la durée max de transition', () => {
    const plan = planTransition(track(200), track(180), {
      ...crossfade,
      crossfadeSeconds: 12,
      maxTransitionSeconds: 8,
    })
    expect(plan.fadeSeconds).toBe(8)
  })

  it('morceau très court : fondu limité au tiers de sa longueur', () => {
    const plan = planTransition(track(200), track(9), crossfade)
    expect(plan.fadeSeconds).toBeCloseTo(3)
    const shortA = planTransition(track(6), track(200), crossfade)
    expect(shortA.fadeSeconds).toBeCloseTo(2)
    expect(shortA.startInA).toBeCloseTo(4)
  })

  it('automix sans analyse : repli sur le crossfade', () => {
    expect(planTransition(track(200), track(180), { ...crossfade, mode: 'automix' })).toEqual(
      planTransition(track(200), track(180), crossfade),
    )
  })

  it('trim incohérent : bornes ramenées dans la durée', () => {
    expect(usefulEnd(track(100, 0, 150))).toBe(100)
    expect(usefulEnd(track(100, 50, 20))).toBe(50)
  })
})

describe('equalPowerCurve', () => {
  it('conserve la puissance : in² + out² = 1 à chaque point', () => {
    const fadeIn = equalPowerCurve('in')
    const fadeOut = equalPowerCurve('out')
    for (let i = 0; i < fadeIn.length; i += 17) {
      expect((fadeIn[i] ?? 0) ** 2 + (fadeOut[i] ?? 0) ** 2).toBeCloseTo(1, 5)
    }
    expect(fadeIn[0]).toBe(0)
    expect(fadeOut[fadeOut.length - 1]).toBeCloseTo(0, 6)
  })
})

describe('file d’attente', () => {
  it('suivant selon le mode repeat', () => {
    expect(nextIndex(3, 0, 'off', true)).toBe(1)
    expect(nextIndex(3, 2, 'off', true)).toBeNull()
    expect(nextIndex(3, 2, 'all', true)).toBe(0)
    expect(nextIndex(3, 1, 'one', true)).toBe(1)
    expect(nextIndex(3, 1, 'one', false)).toBe(2)
    expect(nextIndex(0, 0, 'all', true)).toBeNull()
  })

  it('précédent : redémarre au-delà de 3 s', () => {
    expect(previousAction(2, 10, 5, 'off')).toEqual({ kind: 'restart' })
    expect(previousAction(2, 1, 5, 'off')).toEqual({ kind: 'jump', index: 1 })
    expect(previousAction(0, 1, 5, 'off')).toEqual({ kind: 'restart' })
    expect(previousAction(0, 1, 5, 'all')).toEqual({ kind: 'jump', index: 4 })
  })

  it('shuffle : même contenu, ordre différent, déterministe avec un générateur fixe', () => {
    const items = [1, 2, 3, 4, 5, 6]
    let seed = 0.42
    const random = () => (seed = (seed * 9301 + 0.49297) % 1)
    const out = shuffled(items, random)
    expect([...out].sort()).toEqual(items)
    expect(out).not.toEqual(items)
  })

  it('déplacement et index du morceau en cours', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(indexAfterMove(1, 1, 3)).toBe(3)
    expect(indexAfterMove(2, 0, 3)).toBe(1)
    expect(indexAfterMove(1, 3, 0)).toBe(2)
    expect(indexAfterMove(1, 2, 3)).toBe(1)
  })
})
