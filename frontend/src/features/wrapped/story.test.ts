import { beforeEach, describe, expect, it } from 'vitest'

import { setLanguageForTests } from '@/lib/i18n'
import type { Track, Wrapped } from '@/lib/types'

import { defaultYear, retroSeason } from './season'
import {
  dayLabel,
  equivalences,
  heatWeeks,
  keyName,
  longMinutes,
  peakHour,
  personaFor,
  slidesFor,
  tempoLine,
} from './story'

function wrapped(patch: Partial<Wrapped> = {}): Wrapped {
  return {
    year: 2026,
    years: [2026],
    plays: 100,
    minutes: 400,
    tracks: 40,
    artists: 10,
    new_artists: 4,
    since: '2026-09-01',
    until: '2026-12-15',
    top_artists: [
      { name: 'A', plays: 20, minutes: 60, photo_url: null },
      { name: 'B', plays: 15, minutes: 40, photo_url: null },
      { name: 'C', plays: 10, minutes: 30, photo_url: null },
    ],
    top_tracks: [{ track: { id: 1, title: 'Son', duration_s: 200 } as Track, plays: 12 }],
    hours: Array.from({ length: 24 }, (_, h) => (h === 18 ? 10 : 1)),
    weekdays: [1, 1, 1, 1, 1, 1, 1],
    months: Array.from({ length: 12 }, () => 0),
    days: [
      { date: '2026-09-01', minutes: 30 },
      { date: '2026-09-02', minutes: 50 },
    ],
    top_day: { date: '2026-09-02', minutes: 50 },
    streak: 2,
    bpm: 110,
    fastest: null,
    slowest: null,
    keys: [{ camelot: '8A', plays: 10 }],
    minor_share: 0.5,
    night_share: 0.1,
    morning_share: 0.1,
    first: null,
    playlist_id: null,
    ...patch,
  }
}

beforeEach(() => {
  setLanguageForTests('fr')
})

describe('rétro de l’année', () => {
  it('montre tous les écrans quand il y a de quoi', () => {
    expect(slidesFor(wrapped())).toEqual([
      'intro',
      'minutes',
      'calendar',
      'artist',
      'console',
      'track',
      'tempo',
      'key',
      'clock',
      'card',
    ])
  })

  it('saute les écrans vides (pas de tempo, de tonalité ni d’heure : écoutes reprises d’avant)', () => {
    const w = wrapped({ bpm: null, keys: [], hours: Array.from({ length: 24 }, () => 0), days: [] })
    expect(slidesFor(w)).toEqual(['intro', 'minutes', 'artist', 'console', 'track', 'card'])
    expect(slidesFor(wrapped({ plays: 0 }))).toEqual(['intro'])
  })

  it('profil d’écoute : le trait le plus marqué', () => {
    expect(personaFor(wrapped({ night_share: 0.5 })).id).toBe('night')
    expect(personaFor(wrapped({ morning_share: 0.4 })).id).toBe('morning')
    const fan = wrapped({ top_artists: [{ name: 'Nekfeu', plays: 60, minutes: 1, photo_url: null }] })
    expect(personaFor(fan).title).toBe('Fidèle')
    expect(personaFor(fan).line).toContain('Nekfeu')
    expect(personaFor(wrapped({ bpm: 128 })).id).toBe('tempo')
    expect(personaFor(wrapped({ artists: 30, tracks: 40 })).id).toBe('explorer')
    expect(personaFor(wrapped({ minor_share: 0.8 })).id).toBe('melancholy')
    expect(personaFor(wrapped({ bpm: 90 })).id).toBe('slow')
    expect(personaFor(wrapped()).id).toBe('eclectic')
  })

  it('nomme les tonalités Camelot', () => {
    expect(keyName('8A')).toBe('La mineur')
    expect(keyName('8B')).toBe('Do majeur')
    expect(keyName('11A')).toBe('Fa♯ mineur')
    expect(keyName('zz')).toBe('zz')
    setLanguageForTests('en')
    expect(keyName('5A')).toBe('C minor')
  })

  it('calendrier en semaines, lundi en haut, au moins 4 semaines', () => {
    // Le 2 septembre 2026 est un mercredi.
    const weeks = heatWeeks([
      { date: '2026-09-02', minutes: 10 },
      { date: '2026-09-04', minutes: 5 },
    ])
    expect(weeks).toHaveLength(4)
    expect(weeks[0]?.map((c) => c.date)[0]).toBe('2026-08-31')
    expect(weeks[0]?.map((c) => c.minutes)).toEqual([null, null, 10, 0, 5, null, null])
    expect(heatWeeks([])).toEqual([])
  })

  it('durées, équivalences, heure de pointe, dates', () => {
    expect(longMinutes(42)).toBe('42 min')
    expect(longMinutes(125)).toBe('2 h 05')
    expect(longMinutes(1500)).toBe('1 j 1 h')
    const items = equivalences(wrapped({ minutes: 400 }))
    expect(items.map((i) => i.value)).toEqual(['6 h 40', '120×', '3'])
    expect(items[1]?.label).toBe('« Son » en boucle')
    expect(peakHour(wrapped().hours)).toBe(18)
    expect(peakHour(Array.from({ length: 24 }, () => 0))).toBeNull()
    expect(dayLabel('2026-09-01')).toBe('1er septembre')
    expect(dayLabel('2026-12-12')).toBe('12 décembre')
    expect(tempoLine(130)).toBe('Ça va vite. Très vite.')
  })

  it('saison : décembre pour l’année en cours, janvier pour celle qui finit', () => {
    expect(retroSeason(new Date(2026, 11, 16))).toBe(2026)
    expect(retroSeason(new Date(2027, 0, 10))).toBe(2026)
    expect(retroSeason(new Date(2026, 5, 1))).toBeNull()
    expect(defaultYear(new Date(2027, 0, 10))).toBe(2026)
    expect(defaultYear(new Date(2026, 7, 10))).toBe(2026)
  })
})
