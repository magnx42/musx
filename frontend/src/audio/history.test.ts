import { describe, expect, it } from 'vitest'

import { PlayHistory, previousPlacement, type HistoryStorage } from './history'

const t = (id: number) => ({ id })

describe('PlayHistory', () => {
  it('revient au morceau réellement joué avant, pas au voisin de la nouvelle file', () => {
    const h = new PlayHistory()
    h.started(t(1)) // X en cours
    h.started(t(7)) // Y lancé depuis l'accueil (file remplacée)
    expect(h.takePrevious()).toEqual(t(1))
  })

  it("ne s'empile pas en revenant en arrière (pas de ping-pong)", () => {
    const h = new PlayHistory()
    h.started(t(1))
    h.started(t(2))
    h.started(t(3))
    const back = h.takePrevious()
    expect(back).toEqual(t(2))
    if (back) h.started(back, true)
    expect(h.takePrevious()).toEqual(t(1))
    expect(h.takePrevious()).toBeNull()
  })

  it('ignore un redémarrage du même morceau', () => {
    const h = new PlayHistory()
    h.started(t(1))
    h.started(t(1))
    expect(h.size).toBe(0)
  })
})

describe('previousPlacement', () => {
  it('saute juste avant quand le morceau y est', () => {
    expect(previousPlacement([1, 2, 3], 2, 2)).toEqual({ kind: 'jump', index: 1 })
  })
  it('le retrouve plus haut dans la file', () => {
    expect(previousPlacement([4, 1, 5, 6], 3, 1)).toEqual({ kind: 'jump', index: 1 })
  })
  it('le réinsère sinon (file remplacée)', () => {
    expect(previousPlacement([8, 9, 7], 2, 1)).toEqual({ kind: 'insert' })
  })
})

describe('PlayHistory persistant', () => {
  it('survit à un rechargement de la page', () => {
    const data = new Map<string, string>()
    const storage: HistoryStorage = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        data.set(k, v)
      },
    }
    const before = new PlayHistory(storage)
    before.started(t(3))
    before.started(t(1))
    const after = new PlayHistory(storage) // nouvelle page
    expect(after.takePrevious()).toEqual(t(3))
  })

  it('ignore un stockage corrompu', () => {
    const storage: HistoryStorage = { getItem: () => '{pas du json', setItem: () => undefined }
    expect(new PlayHistory(storage).takePrevious()).toBeNull()
  })
})
