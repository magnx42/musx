import { beforeEach, describe, expect, it } from 'vitest'

import type { Suggestion, Track } from '@/lib/types'

import { useRadio } from './radio'

const s = (id: string, track: Track | null = null): Suggestion => ({
  youtube_id: id,
  title: `Titre ${id}`,
  artists: ['A'],
  album: null,
  duration_s: 180,
  thumbnail: null,
  kind: 'official',
  track,
})

describe('useRadio', () => {
  beforeEach(() => {
    useRadio.getState().begin('radio:1', ['seed'])
  })

  it('ne repropose jamais une suggestion déjà vue (ni le départ)', () => {
    const radio = useRadio.getState()
    radio.add([s('seed'), s('a'), s('b')])
    useRadio.getState().remove('a')
    useRadio.getState().add([s('a'), s('b'), s('c')])
    expect(useRadio.getState().entries.map((e) => e.key)).toEqual(['b', 'c'])
  })

  it('une suggestion déjà dans la bibliothèque arrive prête, sans téléchargement', () => {
    useRadio.getState().add([s('a', { id: 7 } as Track), s('b')])
    const [a, b] = useRadio.getState().entries
    expect(a?.status).toBe('ready')
    expect(b?.status).toBe('idle')
  })

  it('déplacer et « Lire ensuite » réordonnent la liste', () => {
    useRadio.getState().add([s('a'), s('b'), s('c'), s('d')])
    useRadio.getState().move(3, 1)
    expect(useRadio.getState().entries.map((e) => e.key)).toEqual(['a', 'd', 'b', 'c'])
    useRadio.getState().toTop('c')
    expect(useRadio.getState().entries.map((e) => e.key)).toEqual(['c', 'a', 'd', 'b'])
  })

  it('la fin de la radio vide la liste', () => {
    useRadio.getState().add([s('a')])
    useRadio.getState().end()
    expect(useRadio.getState().context).toBeNull()
    expect(useRadio.getState().entries).toEqual([])
  })
})
