import { describe, expect, it } from 'vitest'

import type { SearchResult } from '@/lib/types'

import { artistEntry, pushEntry, songEntry, type SearchHistoryEntry } from './searchHistory'

const song = (id: string): SearchResult => ({
  youtube_id: id,
  title: `Titre ${id}`,
  artists: ['A'],
  album: null,
  duration_s: 180,
  thumbnail: null,
  kind: 'official',
  flags: [],
  score: 1,
  track_id: null,
  job_status: null,
})

describe('historique de recherche', () => {
  it('met le plus récent en tête', () => {
    const list = pushEntry(pushEntry([], songEntry(song('a'))), artistEntry('Nekfeu'))
    expect(list.map((e) => e.key)).toEqual(['artist:nekfeu', 'song:a'])
  })

  it('remonte un élément déjà présent sans le dupliquer', () => {
    let list: SearchHistoryEntry[] = []
    for (const id of ['a', 'b', 'c']) list = pushEntry(list, songEntry(song(id)))
    list = pushEntry(list, songEntry(song('a')))
    expect(list.map((e) => e.key)).toEqual(['song:a', 'song:c', 'song:b'])
    // Même artiste, autre casse : une seule entrée.
    list = pushEntry(pushEntry(list, artistEntry('Nekfeu')), artistEntry('NEKFEU'))
    expect(list.filter((e) => e.kind === 'artist')).toHaveLength(1)
  })

  it('ne garde que les 20 derniers', () => {
    let list: SearchHistoryEntry[] = []
    for (let i = 0; i < 30; i++) list = pushEntry(list, songEntry(song(String(i))))
    expect(list).toHaveLength(20)
    expect(list[0]?.key).toBe('song:29')
    expect(list.at(-1)?.key).toBe('song:10')
  })
})
