/**
 * Bilan de l'année (D-063) : tout ce qui se calcule sans dessiner. Profil d'écoute, ordre des
 * écrans, calendrier, roue des tonalités, équivalences.
 */
import { locale, t } from '@/lib/i18n'
import type { Wrapped } from '@/lib/types'

export type SlideId =
  | 'intro'
  | 'minutes'
  | 'calendar'
  | 'artist'
  | 'console'
  | 'track'
  | 'setlist'
  | 'tempo'
  | 'key'
  | 'clock'
  | 'card'

/** Écrans du bilan, sans ceux qui n'auraient rien à montrer. */
export function slidesFor(w: Wrapped): SlideId[] {
  if (w.plays === 0) return ['intro']
  const out: SlideId[] = ['intro', 'minutes']
  if (w.days.length >= 2) out.push('calendar')
  if (w.top_artists.length) out.push('artist')
  if (w.top_artists.length >= 3) out.push('console')
  if (w.top_tracks.length) out.push('track')
  if (w.top_tracks.length >= 3) out.push('setlist')
  if (w.bpm) out.push('tempo')
  if (w.keys.length) out.push('key')
  if (w.hours.some((n) => n > 0)) out.push('clock')
  out.push('card')
  return out
}

export interface Persona {
  id: string
  title: string
  line: string
}

/** Le profil d'écoute : le premier trait marqué l'emporte, « éclectique » sinon. */
export function personaFor(w: Wrapped): Persona {
  const top = w.top_artists[0]
  const loyalty = top && w.plays ? top.plays / w.plays : 0
  if ((w.night_share ?? 0) >= 0.35)
    return {
      id: 'night',
      title: t('Oiseau de nuit', 'Night owl'),
      line: t('La ville dort, toi tu montes le son.', 'The city sleeps, you turn it up.'),
    }
  if ((w.morning_share ?? 0) >= 0.35)
    return {
      id: 'morning',
      title: t('Lève-tôt', 'Early riser'),
      line: t('Ta journée commence en musique.', 'Your day starts with music.'),
    }
  if (loyalty >= 0.3 && w.artists >= 3)
    return {
      id: 'loyal',
      title: t('Fidèle', 'Ride or die'),
      line: t(
        `Un artiste, une obsession : ${top?.name ?? ''}.`,
        `One artist, one obsession: ${top?.name ?? ''}.`,
      ),
    }
  if ((w.bpm ?? 0) >= 124)
    return {
      id: 'tempo',
      title: t('Accro au tempo', 'Tempo addict'),
      line: t('Toujours plus vite, toujours plus fort.', 'Faster, louder, always.'),
    }
  if (w.artists >= 15 && w.artists / Math.max(1, w.tracks) >= 0.6)
    return {
      id: 'explorer',
      title: t('Explorateur', 'Explorer'),
      line: t('Jamais deux fois le même artiste.', 'Never the same artist twice.'),
    }
  if ((w.minor_share ?? 0) >= 0.65)
    return {
      id: 'melancholy',
      title: t('Âme mélancolique', 'Melancholic soul'),
      line: t('Les tonalités mineures te vont si bien.', 'Minor keys suit you so well.'),
    }
  if (w.bpm && w.bpm <= 95)
    return {
      id: 'slow',
      title: t('Contemplatif', 'Slow burner'),
      line: t('Tu prends le temps d’écouter.', 'You take your time.'),
    }
  return {
    id: 'eclectic',
    title: t('Éclectique', 'Eclectic'),
    line: t('Un peu de tout, beaucoup de bon.', 'A bit of everything, lots of good.'),
  }
}

/** Phrase du tempo moyen. */
export function tempoLine(bpm: number): string {
  if (bpm < 90) return t('Tempo de croisière : tu prends ton temps.', 'Cruising speed: you take your time.')
  if (bpm < 112) return t('Le groove, le vrai.', 'Pure groove.')
  if (bpm < 128) return t('Tempo de club : ça danse.', 'Club tempo: people are dancing.')
  return t('Ça va vite. Très vite.', 'Fast. Very fast.')
}

const MINOR_FR = ['La♭', 'Mi♭', 'Si♭', 'Fa', 'Do', 'Sol', 'Ré', 'La', 'Mi', 'Si', 'Fa♯', 'Ré♭']
const MINOR_EN = ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'D♭']
const MAJOR_FR = ['Si', 'Fa♯', 'Ré♭', 'La♭', 'Mi♭', 'Si♭', 'Fa', 'Do', 'Sol', 'Ré', 'La', 'Mi']
const MAJOR_EN = ['B', 'F♯', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E']

export interface CamelotKey {
  number: number
  minor: boolean
}

export function parseCamelot(code: string): CamelotKey | null {
  const m = /^(1[0-2]|[1-9])([AB])$/.exec(code)
  if (!m) return null
  return { number: Number(m[1]), minor: m[2] === 'A' }
}

/** « 8A » → « La mineur » ; inconnue : le code tel quel. */
export function keyName(code: string): string {
  const key = parseCamelot(code)
  if (!key) return code
  const i = key.number - 1
  if (key.minor) return t(`${MINOR_FR[i] ?? ''} mineur`, `${MINOR_EN[i] ?? ''} minor`)
  return t(`${MAJOR_FR[i] ?? ''} majeur`, `${MAJOR_EN[i] ?? ''} major`)
}

export interface HeatCell {
  date: string
  /** null : hors de la période (avant la première écoute, après la dernière). */
  minutes: number | null
}

function isoDay(d: Date): string {
  return `${String(d.getUTCFullYear())}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

/**
 * Calendrier en colonnes de semaines (lundi en haut), de la semaine de la première écoute à
 * celle de la dernière. Au moins 4 semaines, pour ne pas dessiner trois cases géantes.
 */
export function heatWeeks(days: { date: string; minutes: number }[], minWeeks = 4): HeatCell[][] {
  if (!days.length) return []
  const minutes = new Map(days.map((d) => [d.date, d.minutes]))
  const first = new Date(`${days[0]?.date ?? ''}T00:00:00Z`)
  const last = new Date(`${days[days.length - 1]?.date ?? ''}T00:00:00Z`)
  const start = new Date(first)
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7))
  const weeks: HeatCell[][] = []
  const cursor = new Date(start)
  while (cursor <= last || weeks.length < minWeeks) {
    const week: HeatCell[] = []
    for (let i = 0; i < 7; i++) {
      const iso = isoDay(cursor)
      const inRange = cursor >= first && cursor <= last
      week.push({ date: iso, minutes: inRange ? (minutes.get(iso) ?? 0) : null })
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }
    weeks.push(week)
  }
  return weeks
}

/** « 2 j 3 h », « 5 h 12 », « 42 min ». */
export function longMinutes(minutes: number): string {
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60
  if (days > 0) return t(`${String(days)} j ${String(hours)} h`, `${String(days)} d ${String(hours)} h`)
  if (hours > 0) return `${String(hours)} h ${String(rest).padStart(2, '0')}`
  return `${String(rest)} min`
}

export interface Equivalence {
  value: string
  label: string
}

/** Ce que représentent ces minutes, en images. */
export function equivalences(w: Wrapped): Equivalence[] {
  const out: Equivalence[] = []
  if (w.minutes >= 60)
    out.push({ value: longMinutes(w.minutes), label: t('de musique, non-stop', 'of music, non-stop') })
  const top = w.top_tracks[0]?.track
  if (top && top.duration_s > 0) {
    const loops = Math.floor((w.minutes * 60) / top.duration_s)
    if (loops >= 2)
      out.push({
        value: `${loops.toLocaleString(locale())}×`,
        label: t(`« ${top.title} » en boucle`, `“${top.title}” on repeat`),
      })
  }
  const trains = Math.floor(w.minutes / 120)
  if (trains >= 1)
    out.push({
      value: trains.toLocaleString(locale()),
      label:
        trains > 1
          ? t('trajets Paris – Lyon en TGV', 'Paris – Lyon train rides')
          : t('trajet Paris – Lyon en TGV', 'Paris – Lyon train ride'),
    })
  return out
}

/** Heure la plus écoutée (0-23), ou null. */
export function peakHour(hours: number[]): number | null {
  let best = -1
  let at: number | null = null
  hours.forEach((n, h) => {
    if (n > best && n > 0) {
      best = n
      at = h
    }
  })
  return at
}

/** « 12 décembre » / « December 12 » (date ISO, sans fuseau). */
export function dayLabel(iso: string, withWeekday = false): string {
  const date = new Date(`${iso}T12:00:00Z`)
  const label = date.toLocaleDateString(locale(), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
    ...(withWeekday ? { weekday: 'long' } : {}),
  })
  // « 1er septembre », pas « 1 septembre ».
  if (date.getUTCDate() !== 1 || locale() !== 'fr-FR') return label
  return label.replace(/(^|\s)1(?=\s)/, (match) => `${match}er`)
}

/** Part en pourcentage arrondi. */
export function percent(share: number): string {
  const n = String(Math.round(share * 100))
  return t(`${n} %`, `${n}%`)
}
