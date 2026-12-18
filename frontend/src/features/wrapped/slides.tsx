import {
  Disc3,
  Flame,
  Gauge,
  Headphones,
  ListMusic,
  ListPlus,
  Music2,
  Play,
  RotateCcw,
  Share2,
  Turtle,
  Zap,
} from 'lucide-react'
import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react'

import { useNavigate } from 'react-router'

import { player } from '@/audio/controller'
import { locale, t } from '@/lib/i18n'
import { useCreateWrappedPlaylist, usePlaylistImage } from '@/lib/queries'
import type { Wrapped } from '@/lib/types'
import { toast } from '@/stores/toasts'
import { Logo } from '@/ui/Logo'

import { renderMixCover, shareCard } from './shareCard'
import {
  dayLabel,
  equivalences,
  heatWeeks,
  keyName,
  longMinutes,
  parseCamelot,
  peakHour,
  percent,
  tempoLine,
  type Persona,
  type SlideId,
} from './story'

interface SlideProps {
  id: SlideId
  w: Wrapped
  persona: Persona
  onStart: (withMusic: boolean) => void
  onReplay: () => void
  onPlayAll: () => void
}

/** Délai d'apparition (ms) pour les cascades : `style={delay(400)}`. */
function delay(ms: number): CSSProperties {
  return { ['--d' as string]: `${String(ms)}ms` }
}

function number(n: number): string {
  return n.toLocaleString(locale())
}

function Kicker({ children, at = 0 }: { children: ReactNode; at?: number }) {
  return (
    <p className="wr-kicker wr-up" style={delay(at)}>
      {children}
    </p>
  )
}

export function SlideView(props: SlideProps) {
  switch (props.id) {
    case 'intro':
      return <Intro {...props} />
    case 'minutes':
      return <Minutes w={props.w} />
    case 'calendar':
      return <Calendar w={props.w} />
    case 'artist':
      return <TopArtist w={props.w} />
    case 'console':
      return <Console w={props.w} />
    case 'track':
      return <TopTrack w={props.w} />
    case 'setlist':
      return <Setlist w={props.w} />
    case 'tempo':
      return <Tempo w={props.w} />
    case 'key':
      return <KeyWheel w={props.w} />
    case 'clock':
      return <Clock w={props.w} />
    case 'card':
      return <Card {...props} />
  }
}

// --- 1. Ouverture : un vinyle se pose ---------------------------------------------------------

function Intro({ w, onStart }: SlideProps) {
  const empty = w.plays === 0
  const range =
    w.since && w.until
      ? w.since === w.until
        ? dayLabel(w.since)
        : t(`Du ${dayLabel(w.since)} au ${dayLabel(w.until)}`, `${dayLabel(w.since)} – ${dayLabel(w.until)}`)
      : ''
  return (
    <div className="flex h-full flex-col items-center justify-center gap-8 px-7 text-center">
      <div className="wr-turntable" aria-hidden="true">
        <div className="wr-vinyl wr-drop">
          <span className="wr-vinyl-label">
            <span className="display text-xl">{w.year}</span>
          </span>
        </div>
        <span className="wr-tonearm" />
      </div>
      <div className="space-y-3">
        <Kicker at={500}>musX</Kicker>
        <h1 className="display wr-up text-[3.2rem] leading-[0.9] md:text-6xl" style={delay(650)}>
          {empty
            ? t('Ton année commence ici.', 'Your year starts here.')
            : t(`Ton ${String(w.year)}, mixé.`, `Your ${String(w.year)}, mixed.`)}
        </h1>
        <p className="wr-up text-base text-white/80" style={delay(850)}>
          {empty
            ? t(
                'Écoute quelques sons : ta rétro se remplira toute seule.',
                'Play a few tracks: your rewind fills itself in.',
              )
            : `${range} · ${t(`${number(w.plays)} écoutes`, `${number(w.plays)} plays`)}`}
        </p>
      </div>
      {!empty && (
        <div className="wr-up flex w-full max-w-xs flex-col gap-2" style={delay(1050)}>
          <button
            type="button"
            className="wr-button wr-button-primary"
            onClick={() => {
              onStart(true)
            }}
          >
            <Headphones aria-hidden="true" className="size-5" />
            {t('Lancer le set', 'Start the set')}
          </button>
          <button
            type="button"
            className="wr-button"
            onClick={() => {
              onStart(false)
            }}
          >
            {t('Sans la musique', 'Without music')}
          </button>
          <p className="pt-1 text-xs text-white/55">
            {t(
              'À droite pour avancer, à gauche pour revenir, appui long pour figer.',
              'Right to go on, left to go back, hold to pause.',
            )}
          </p>
        </div>
      )}
    </div>
  )
}

// --- 2. Le compteur : un totaliseur à rouleaux sur la forme d'onde de l'année ----------------

function Odometer({ value }: { value: number }) {
  const text = number(value)
  let digitIndex = 0
  const chars = Array.from(text)
  const digits = chars.filter((c) => /\d/.test(c)).length
  return (
    <span className="wr-odometer display" aria-label={text}>
      {chars.map((char, i) => {
        if (!/\d/.test(char)) {
          return (
            <span key={i} aria-hidden="true" className="wr-odo-sep">
              {char === ' ' || char === ' ' ? ' ' : char}
            </span>
          )
        }
        const n = Number(char)
        const order = digits - digitIndex++
        return (
          <span key={i} aria-hidden="true" className="wr-odo-digit">
            <span
              className="wr-odo-roll"
              style={{
                ['--to' as string]: String(10 + n),
                ['--d' as string]: `${String(300 + order * 120)}ms`,
              }}
            >
              {Array.from({ length: 20 }, (_, k) => (
                <span key={k}>{k % 10}</span>
              ))}
            </span>
          </span>
        )
      })}
    </span>
  )
}

function DayWave({ days }: { days: { minutes: number }[] }) {
  const max = Math.max(1, ...days.map((d) => d.minutes))
  // Au plus 64 barres : on regroupe les jours voisins.
  const groups = Math.min(64, days.length)
  const bars = Array.from({ length: groups }, (_, g) => {
    const from = Math.floor((g * days.length) / groups)
    const to = Math.floor(((g + 1) * days.length) / groups)
    const slice = days.slice(from, Math.max(to, from + 1))
    return Math.max(...slice.map((d) => d.minutes)) / max
  })
  return (
    <div className="wr-wave" aria-hidden="true">
      {bars.map((v, i) => (
        <span
          key={i}
          style={{ ['--v' as string]: String(Math.max(0.06, v)), ['--d' as string]: `${String(i * 18)}ms` }}
        />
      ))}
    </div>
  )
}

function Minutes({ w }: { w: Wrapped }) {
  const items = equivalences(w)
  return (
    <div className="flex h-full flex-col justify-center px-7">
      {w.days.length >= 2 && <DayWave days={w.days} />}
      <div className="relative">
        <Kicker>{t('Le compteur', 'The counter')}</Kicker>
        <p className="mt-3 text-[5.2rem] leading-none md:text-[6.5rem]">
          <Odometer value={w.minutes} />
        </p>
        <p className="display wr-up mt-2 text-3xl" style={delay(1500)}>
          {t('minutes d’écoute', 'minutes listened')}
        </p>
        <ul className="mt-10 space-y-3">
          {items.map((item, i) => (
            <li key={item.label} className="wr-up flex items-baseline gap-3" style={delay(2100 + i * 350)}>
              <span className="display min-w-[5.5rem] text-2xl text-[var(--wr-hi)]">{item.value}</span>
              <span className="text-sm text-white/80">{item.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

// --- 3. Le calendrier : les jours s'allument en vague ------------------------------------------

function Calendar({ w }: { w: Wrapped }) {
  const weeks = useMemo(() => heatWeeks(w.days), [w.days])
  const max = Math.max(1, ...w.days.map((d) => d.minutes))
  const record = w.top_day
  return (
    <div className="flex h-full flex-col justify-center gap-8 px-7">
      <div>
        <Kicker>{t('Ton calendrier', 'Your calendar')}</Kicker>
        {record && (
          <h2 className="display wr-up mt-3 text-[2.6rem] leading-[0.95]" style={delay(150)}>
            {t(`Le ${dayLabel(record.date)},`, `On ${dayLabel(record.date)},`)}
            <br />
            <span className="text-[var(--wr-hi)]">{longMinutes(record.minutes)}</span>{' '}
            {t('de son.', 'of sound.')}
          </h2>
        )}
      </div>
      <div
        className="wr-heat"
        style={{
          gridTemplateColumns: `repeat(${String(weeks.length)}, minmax(0, 1fr))`,
          maxWidth: `${String(weeks.length * 44)}px`,
        }}
        role="img"
        aria-label={t(`${String(w.days.length)} jours d’écoute`, `${String(w.days.length)} listening days`)}
      >
        {weeks.map((week, x) =>
          week.map((cell, y) => (
            <span
              key={cell.date}
              data-out={cell.minutes === null || undefined}
              data-record={cell.date === record?.date || undefined}
              style={{
                gridColumn: x + 1,
                gridRow: y + 1,
                ['--v' as string]: String(cell.minutes ? 0.25 + (0.75 * cell.minutes) / max : 0),
                ['--d' as string]: `${String(400 + (x + y) * 45)}ms`,
              }}
            />
          )),
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Stat
          at={1300}
          icon={<Flame className="size-5" />}
          value={String(w.streak)}
          label={w.streak > 1 ? t('jours d’affilée', 'days in a row') : t('jour d’affilée', 'day in a row')}
        />
        <Stat
          at={1500}
          icon={<Disc3 className="size-5" />}
          value={String(w.days.length)}
          label={t('jours d’écoute', 'listening days')}
        />
      </div>
    </div>
  )
}

function Stat({ icon, value, label, at }: { icon: ReactNode; value: string; label: string; at: number }) {
  return (
    <div className="wr-chip wr-up" style={delay(at)}>
      <span className="text-[var(--wr-hi)]" aria-hidden="true">
        {icon}
      </span>
      <span className="display text-3xl">{value}</span>
      <span className="text-xs text-white/75">{label}</span>
    </div>
  )
}

// --- 4. Artiste n°1 : l'iris s'ouvre, son nom tourne autour ------------------------------------

function TopArtist({ w }: { w: Wrapped }) {
  const artist = w.top_artists[0]
  const ring = useId()
  if (!artist) return null
  const name = artist.name.toUpperCase()
  // Espaces insécables : SVG fusionne les espaces ordinaires, la jointure de l'anneau se collait.
  const repeated = Array.from(
    { length: Math.max(2, Math.ceil(46 / (name.length + 3))) },
    () => `${name}\u00a0•\u00a0`,
  ).join('')
  return (
    <div className="flex h-full flex-col items-center justify-center gap-7 px-7 text-center">
      <Kicker>{t('Ton artiste n°1', 'Your #1 artist')}</Kicker>
      <div className="wr-iris-wrap">
        <svg viewBox="0 0 300 300" className="wr-ring" aria-hidden="true">
          <defs>
            <path id={ring} d="M150,150 m-132,0 a132,132 0 1,1 264,0 a132,132 0 1,1 -264,0" />
          </defs>
          <text>
            <textPath href={`#${ring}`} textLength="829" lengthAdjust="spacing">
              {repeated}
            </textPath>
          </text>
        </svg>
        <div className="wr-iris">
          {artist.photo_url ? (
            <img src={artist.photo_url} alt="" className="size-full object-cover" />
          ) : (
            <span className="display flex size-full items-center justify-center bg-white/10 text-8xl">
              {artist.name.slice(0, 1)}
            </span>
          )}
        </div>
      </div>
      <div>
        <h2 className="display wr-up text-[3rem] leading-[0.9] break-words md:text-6xl" style={delay(900)}>
          {artist.name}
        </h2>
        <p className="wr-up mt-3 text-white/80" style={delay(1150)}>
          {t(
            `${number(artist.plays)} écoutes · ${longMinutes(artist.minutes)}`,
            `${number(artist.plays)} plays · ${longMinutes(artist.minutes)}`,
          )}
        </p>
      </div>
    </div>
  )
}

// --- 5. La console : un fader et un vu-mètre par artiste ---------------------------------------

const LEDS = 14

function Console({ w }: { w: Wrapped }) {
  const top = w.top_artists.slice(0, 5)
  const max = Math.max(1, ...top.map((a) => a.plays))
  return (
    <div className="flex h-full flex-col justify-center gap-6 px-6">
      <div>
        <Kicker>{t('La console', 'The mixer')}</Kicker>
        <h2 className="display wr-up mt-3 text-[2.5rem] leading-[0.95]" style={delay(150)}>
          {t('Ton top 5 artistes, à fond.', 'Your top 5 artists, maxed out.')}
        </h2>
      </div>
      <div className="wr-mixer">
        {top.map((artist, i) => {
          const level = artist.plays / max
          const lit = Math.max(1, Math.round(level * LEDS))
          return (
            <div key={artist.name} className="wr-channel" style={delay(500 + i * 160)}>
              <span className="wr-channel-rank display">{i + 1}</span>
              <div className="wr-strip" aria-hidden="true">
                <div className="wr-meter">
                  {Array.from({ length: LEDS }, (_, k) => (
                    <span
                      key={k}
                      data-on={k < lit || undefined}
                      data-warm={(k >= LEDS - 6 && k < LEDS - 3) || undefined}
                      data-hot={k >= LEDS - 3 || undefined}
                      style={delay(700 + i * 160 + k * 55)}
                    />
                  ))}
                </div>
                <div className="wr-fader">
                  <span
                    className="wr-fader-travel"
                    style={{ ['--lvl' as string]: String(level), ...delay(600 + i * 160) }}
                  >
                    <span className="wr-fader-knob" />
                  </span>
                </div>
              </div>
              {artist.photo_url ? (
                <img src={artist.photo_url} alt="" className="wr-channel-photo" />
              ) : (
                <span className="wr-channel-photo display flex items-center justify-center text-lg">
                  {artist.name.slice(0, 1)}
                </span>
              )}
              <span className="wr-channel-name">{artist.name}</span>
              <span className="font-mono text-[10px] text-white/60">{number(artist.plays)}</span>
            </div>
          )
        })}
      </div>
      <p className="wr-up text-sm text-white/80" style={delay(1700)}>
        {w.new_artists > 0
          ? t(
              `${number(w.artists)} artistes écoutés, dont ${number(w.new_artists)} découverts cette année.`,
              `${number(w.artists)} artists played, ${number(w.new_artists)} of them new this year.`,
            )
          : t(`${number(w.artists)} artistes écoutés.`, `${number(w.artists)} artists played.`)}
      </p>
    </div>
  )
}

// --- 6. Son n°1 : le disque sort de sa pochette ------------------------------------------------

function TopTrack({ w }: { w: Wrapped }) {
  const top = w.top_tracks[0]
  if (!top) return null
  const cover = top.track.cover_large_url ?? top.track.cover_url
  return (
    <div className="flex h-full flex-col items-center justify-center gap-8 px-7 text-center">
      <Kicker>{t('Ton son n°1', 'Your #1 track')}</Kicker>
      <div className="wr-record" aria-hidden="true">
        <div className="wr-record-disc">
          <span className="wr-record-vinyl">
            <span
              className="wr-record-label"
              style={cover ? { backgroundImage: `url("${cover}")` } : undefined}
            />
          </span>
        </div>
        <div className="wr-record-sleeve">
          {cover ? (
            <img src={cover} alt="" className="size-full object-cover" />
          ) : (
            <Music2 className="m-auto size-16" />
          )}
        </div>
      </div>
      <div>
        <h2 className="display wr-up text-[2.6rem] leading-[0.92] break-words" style={delay(1200)}>
          {top.track.title}
        </h2>
        <p className="wr-up mt-2 text-lg text-white/85" style={delay(1350)}>
          {top.track.artist}
        </p>
        <p
          className="wr-up mt-4 inline-flex items-center gap-2 rounded-full bg-white/12 px-4 py-1.5 text-sm"
          style={delay(1600)}
        >
          <Flame aria-hidden="true" className="size-4 text-[var(--wr-hi)]" />
          {t(`écouté ${number(top.plays)} fois`, `played ${number(top.plays)} times`)}
        </p>
      </div>
      <button
        type="button"
        className="wr-button wr-up"
        style={delay(1800)}
        onClick={() => void player.playTracks([top.track], 0, 'wrapped')}
      >
        <Play aria-hidden="true" className="size-4 fill-current" />
        {t('Écouter', 'Play')}
      </button>
    </div>
  )
}

// --- 7. La setlist : les pochettes basculent comme dans un bac de disques ---------------------

function Setlist({ w }: { w: Wrapped }) {
  return (
    <div className="flex h-full flex-col justify-center gap-7 px-6">
      <div>
        <Kicker>{t('La setlist', 'The setlist')}</Kicker>
        <h2 className="display wr-up mt-3 text-[2.5rem] leading-[0.95]" style={delay(150)}>
          {t('Tes 5 sons de l’année.', 'Your 5 tracks of the year.')}
        </h2>
      </div>
      <ol className="wr-crate space-y-2.5">
        {w.top_tracks.slice(0, 5).map((s, i) => (
          <li key={s.track.id} className="wr-crate-item" style={delay(450 + i * 170)}>
            <span className="wr-crate-rank display">{i + 1}</span>
            {s.track.cover_small_url || s.track.cover_url ? (
              <img
                src={s.track.cover_small_url ?? s.track.cover_url ?? ''}
                alt=""
                className="size-14 shrink-0 rounded-lg object-cover shadow-lg shadow-black/40"
              />
            ) : (
              <span className="size-14 shrink-0 rounded-lg bg-white/10" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{s.track.title}</span>
              <span className="block truncate text-sm text-white/70">{s.track.artist}</span>
            </span>
            <span className="font-mono text-xs text-white/70">{number(s.plays)}×</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

// --- 8. Ton tempo : un cœur qui bat VRAIMENT à ton BPM ----------------------------------------

function Tempo({ w }: { w: Wrapped }) {
  const bpm = w.bpm ?? 0
  const beat = `${(60 / Math.max(40, bpm)).toFixed(3)}s`
  return (
    <div className="flex h-full flex-col items-center justify-center gap-8 px-7 text-center">
      <Kicker>{t('Ton tempo', 'Your tempo')}</Kicker>
      <div className="wr-pulse" style={{ ['--beat' as string]: beat }} aria-hidden="true">
        <span className="wr-pulse-ring" />
        <span className="wr-pulse-ring" style={{ animationDelay: beat }} />
        <span className="wr-pulse-ring" style={{ animationDelay: `calc(${beat} * 2)` }} />
        <span className="wr-pulse-core">
          <span className="display text-6xl leading-none">{Math.round(bpm)}</span>
          <span className="font-mono text-xs tracking-[0.3em] text-white/80">BPM</span>
        </span>
      </div>
      <div>
        <h2 className="display wr-up text-[2.3rem] leading-[0.95]" style={delay(500)}>
          {tempoLine(bpm)}
        </h2>
        <p className="wr-up mt-2 text-sm text-white/75" style={delay(650)}>
          {t(
            'Le cercle bat à ton tempo moyen de l’année.',
            'The circle beats at your average tempo this year.',
          )}
        </p>
      </div>
      <div className="flex w-full flex-col gap-2 text-left">
        {w.fastest && (
          <TempoPill
            at={900}
            icon={<Zap className="size-4" />}
            label={t('Le plus rapide', 'Fastest')}
            title={w.fastest.title}
            bpm={w.fastest.bpm}
          />
        )}
        {w.slowest && w.slowest.track_id !== w.fastest?.track_id && (
          <TempoPill
            at={1100}
            icon={<Turtle className="size-4" />}
            label={t('Le plus lent', 'Slowest')}
            title={w.slowest.title}
            bpm={w.slowest.bpm}
          />
        )}
      </div>
    </div>
  )
}

function TempoPill({
  icon,
  label,
  title,
  bpm,
  at,
}: {
  icon: ReactNode
  label: string
  title: string
  bpm: number
  at: number
}) {
  return (
    <div className="wr-up flex items-center gap-3 rounded-2xl bg-white/10 px-4 py-3" style={delay(at)}>
      <span className="text-[var(--wr-hi)]" aria-hidden="true">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] tracking-[0.14em] text-white/60 uppercase">{label}</span>
        <span className="block truncate text-sm">{title}</span>
      </span>
      <span className="font-mono text-sm">{Math.round(bpm)}</span>
    </div>
  )
}

// --- 9. Ta tonalité : la roue Camelot des DJ tourne et s'arrête sur la tienne -----------------

function KeyWheel({ w }: { w: Wrapped }) {
  const dominant = w.keys[0]
  const max = Math.max(1, ...w.keys.map((k) => k.plays))
  const plays = new Map(w.keys.map((k) => [k.camelot, k.plays]))
  const key = dominant ? parseCamelot(dominant.camelot) : null
  if (!dominant || !key) return null
  // La roue tourne pour amener la tonalité dominante sous le repère, en haut.
  const land = -((key.number % 12) * 30)
  const minor = w.minor_share ?? 0
  const segment = (n: number, outer: number, inner: number) => {
    const a0 = ((n % 12) * 30 - 15 - 90) * (Math.PI / 180)
    const a1 = ((n % 12) * 30 + 15 - 90) * (Math.PI / 180)
    const p = (r: number, a: number) =>
      `${(150 + r * Math.cos(a)).toFixed(2)},${(150 + r * Math.sin(a)).toFixed(2)}`
    return `M${p(outer, a0)} A${String(outer)},${String(outer)} 0 0,1 ${p(outer, a1)} L${p(inner, a1)} A${String(inner)},${String(inner)} 0 0,0 ${p(inner, a0)} Z`
  }
  const label = (n: number, r: number) => {
    const a = ((n % 12) * 30 - 90) * (Math.PI / 180)
    return { x: 150 + r * Math.cos(a), y: 150 + r * Math.sin(a) }
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-7 px-7 text-center">
      <Kicker>{t('Ta tonalité', 'Your key')}</Kicker>
      <div className="wr-wheel-wrap">
        <span className="wr-wheel-pointer" aria-hidden="true" />
        <svg
          viewBox="0 0 300 300"
          className="wr-wheel"
          style={{ ['--land' as string]: `${String(land)}deg` }}
          aria-hidden="true"
        >
          {Array.from({ length: 12 }, (_, i) => i + 1).flatMap((n) =>
            (['B', 'A'] as const).map((mode) => {
              const code = `${String(n)}${mode}`
              const v = (plays.get(code) ?? 0) / max
              const isTop = code === dominant.camelot
              const pos = label(n, mode === 'B' ? 118 : 80)
              return (
                <g key={code}>
                  <path
                    d={mode === 'B' ? segment(n, 140, 98) : segment(n, 97, 60)}
                    className="wr-wheel-seg"
                    data-top={isTop || undefined}
                    style={{ ['--v' as string]: String(v) }}
                  />
                  <text
                    x={pos.x}
                    y={pos.y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className="wr-wheel-text"
                    transform={`rotate(${String((n % 12) * 30)} ${pos.x.toFixed(2)} ${pos.y.toFixed(2)})`}
                  >
                    {code}
                  </text>
                </g>
              )
            }),
          )}
          <circle cx="150" cy="150" r="56" className="wr-wheel-hub" />
        </svg>
        <span className="wr-wheel-center display" aria-hidden="true">
          {dominant.camelot}
        </span>
      </div>
      <div>
        <h2 className="display wr-up text-[2.6rem] leading-[0.95]" style={delay(2300)}>
          {keyName(dominant.camelot)}
        </h2>
        {w.minor_share !== null && (
          <p className="wr-up mt-3 text-white/85" style={delay(2500)}>
            {minor >= 0.5
              ? t(
                  `Mineur à ${percent(minor)} : le cœur un peu mélancolique.`,
                  `${percent(minor)} minor: a slightly melancholic heart.`,
                )
              : t(
                  `Majeur à ${percent(1 - minor)} : plutôt solaire.`,
                  `${percent(1 - minor)} major: a sunny soul.`,
                )}
          </p>
        )}
        <p className="wr-up mt-2 text-xs text-white/60" style={delay(2700)}>
          {t(
            'La roue Camelot des DJ : deux tonalités voisines s’enchaînent sans fausse note.',
            'The DJs’ Camelot wheel: neighbouring keys blend without a clash.',
          )}
        </p>
      </div>
    </div>
  )
}

// --- 10. Ton horloge : une aiguille balaie les 24 heures ---------------------------------------

function hourLine(hour: number): string {
  if (hour >= 22 || hour < 5) return t('Le meilleur, c’est la nuit.', 'The best is at night.')
  if (hour < 12) return t('La musique dès le réveil.', 'Music from the moment you wake up.')
  if (hour < 18) return t('L’après-midi, en fond sonore.', 'Afternoons, on in the background.')
  return t('Le soir, le son à fond.', 'Evenings, turned up loud.')
}

function Clock({ w }: { w: Wrapped }) {
  const peak = peakHour(w.hours)
  const max = Math.max(1, ...w.hours)
  if (peak === null) return null
  return (
    <div className="flex h-full flex-col items-center justify-center gap-8 px-7 text-center">
      <Kicker>{t('Ton horloge', 'Your clock')}</Kicker>
      <div className="wr-clock" style={{ ['--peak' as string]: String(peak) }}>
        <svg viewBox="0 0 300 300" className="size-full" aria-hidden="true">
          {[0, 6, 12, 18].map((h) => {
            const a = (h * 15 - 90) * (Math.PI / 180)
            return (
              <text
                key={h}
                x={150 + 132 * Math.cos(a)}
                y={150 + 132 * Math.sin(a)}
                textAnchor="middle"
                dominantBaseline="central"
                className="wr-clock-mark"
              >
                {h}
              </text>
            )
          })}
          {w.hours.map((n, h) => {
            const a = (h * 15 - 90) * (Math.PI / 180)
            const len = 8 + (n / max) * 62
            const r0 = 50
            return (
              <line
                key={h}
                x1={150 + r0 * Math.cos(a)}
                y1={150 + r0 * Math.sin(a)}
                x2={150 + (r0 + len) * Math.cos(a)}
                y2={150 + (r0 + len) * Math.sin(a)}
                pathLength={1}
                className="wr-clock-bar"
                data-peak={h === peak || undefined}
                data-empty={n === 0 || undefined}
                style={delay(300 + h * 60)}
              />
            )
          })}
        </svg>
        <span className="wr-clock-hand" aria-hidden="true" />
        <span className="wr-clock-center">
          <span className="display text-4xl leading-none">
            {t(`${String(peak)} h`, `${String(peak % 12 || 12)}${peak < 12 ? 'am' : 'pm'}`)}
          </span>
        </span>
      </div>
      <div>
        <h2 className="display wr-up text-[2.4rem] leading-[0.95]" style={delay(1900)}>
          {hourLine(peak)}
        </h2>
        <p className="wr-up mt-2 text-sm text-white/80" style={delay(2100)}>
          {t(
            `Ton heure de pointe : ${String(peak)} h.`,
            `Your peak hour: ${String(peak % 12 || 12)}${peak < 12 ? 'am' : 'pm'}.`,
          )}
        </p>
      </div>
    </div>
  )
}

// --- 11. La carte : ton profil, à garder ou à partager -----------------------------------------

/** Crée « Mix <année> » (top 100) dans la bibliothèque, sur demande ; ensuite, l'ouvre. */
function MixPlaylistButton({ w }: { w: Wrapped }) {
  const navigate = useNavigate()
  const create = useCreateWrappedPlaylist()
  const image = usePlaylistImage()
  const name = `Mix ${String(w.year)}`

  if (w.playlist_id !== null) {
    const id = w.playlist_id
    return (
      <button
        type="button"
        className="wr-button col-span-2"
        onClick={() => void navigate(`/playlists/${String(id)}`)}
      >
        <ListMusic aria-hidden="true" className="size-4" />
        {t(`Ouvrir la playlist ${name}`, `Open the ${name} playlist`)}
      </button>
    )
  }

  const onCreate = async () => {
    try {
      const playlist = await create.mutateAsync(w.year)
      toast.success(
        t(
          `Playlist « ${playlist.name} » ajoutée à ta bibliothèque`,
          `“${playlist.name}” added to your library`,
        ),
      )
      // Pochette en plus : si elle échoue, la mosaïque des pochettes la remplace.
      if (playlist.created)
        await renderMixCover(w.year)
          .then((file) => image.mutateAsync({ id: playlist.id, file }))
          .catch(() => undefined)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Création impossible', 'Couldn’t create it'))
    }
  }

  return (
    <button
      type="button"
      className="wr-button col-span-2"
      disabled={create.isPending}
      onClick={() => void onCreate()}
    >
      <ListPlus aria-hidden="true" className="size-4" />
      {create.isPending
        ? t('Création…', 'Creating…')
        : t(`Créer la playlist ${name}`, `Create the ${name} playlist`)}
    </button>
  )
}

function Card({ w, persona, onReplay, onPlayAll }: SlideProps) {
  const [sharing, setSharing] = useState<'idle' | 'busy' | 'done' | 'error'>('idle')
  const peak = peakHour(w.hours)
  const top = w.top_tracks[0]?.track
  const rows: [string, string][] = [
    [t('Minutes', 'Minutes'), number(w.minutes)],
    [t('Artiste n°1', '#1 artist'), w.top_artists[0]?.name ?? '–'],
    [t('Son n°1', '#1 track'), top?.title ?? '–'],
    [t('Tempo', 'Tempo'), w.bpm ? `${String(Math.round(w.bpm))} BPM` : '–'],
    [t('Tonalité', 'Key'), w.keys[0]?.camelot ?? '–'],
    [t('Heure', 'Hour'), peak === null ? '–' : t(`${String(peak)} h`, `${String(peak)}:00`)],
  ]

  useEffect(() => {
    if (sharing !== 'done' && sharing !== 'error') return
    const timer = window.setTimeout(() => {
      setSharing('idle')
    }, 2500)
    return () => {
      window.clearTimeout(timer)
    }
  }, [sharing])

  return (
    <div className="wr-final flex h-full flex-col justify-center gap-5 px-6 pt-14 pb-6">
      <div className="wr-card wr-card-in">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2">
            <Logo className="size-7" />
            <span className="text-sm font-medium">musX</span>
          </span>
          <span className="font-mono text-xs tracking-[0.2em] text-white/70">
            {t(`RÉTRO ${String(w.year)}`, `${String(w.year)} REWIND`)}
          </span>
        </div>
        <p className="wr-final-gap mt-6 text-xs tracking-[0.18em] text-white/70 uppercase">
          {t('Ton profil', 'Your profile')}
        </p>
        <h2 className="display wr-card-title mt-1 text-[3.1rem] leading-[0.9]">{persona.title}</h2>
        <p className="mt-2 text-sm text-white/85">{persona.line}</p>
        <dl className="wr-final-gap mt-6 grid grid-cols-2 gap-x-4 gap-y-3">
          {rows.map(([label, value], i) => (
            <div key={label} className="wr-up min-w-0" style={delay(500 + i * 90)}>
              <dt className="text-[11px] tracking-[0.12em] text-white/60 uppercase">{label}</dt>
              <dd className="truncate text-base font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="wr-up grid grid-cols-2 gap-2" style={delay(1100)}>
        <button type="button" className="wr-button wr-button-primary col-span-2" onClick={onPlayAll}>
          <Play aria-hidden="true" className="size-4 fill-current" />
          {t(`Lire ton top ${String(w.year)}`, `Play your top ${String(w.year)}`)}
        </button>
        <MixPlaylistButton w={w} />
        <button
          type="button"
          className="wr-button"
          disabled={sharing === 'busy'}
          onClick={() => {
            setSharing('busy')
            shareCard(w, persona)
              .then((outcome) => {
                setSharing(outcome === 'cancelled' ? 'idle' : 'done')
              })
              .catch(() => {
                setSharing('error')
              })
          }}
        >
          <Share2 aria-hidden="true" className="size-4" />
          {sharing === 'busy'
            ? t('Préparation…', 'Preparing…')
            : sharing === 'done'
              ? t('Image prête', 'Image ready')
              : sharing === 'error'
                ? t('Échec', 'Failed')
                : t('Partager', 'Share')}
        </button>
        <button type="button" className="wr-button" onClick={onReplay}>
          <RotateCcw aria-hidden="true" className="size-4" />
          {t('Revoir', 'Replay')}
        </button>
      </div>
      <p className="wr-final-note flex items-center justify-center gap-1.5 text-center text-[11px] text-white/50">
        <Gauge aria-hidden="true" className="size-3.5" />
        {t(
          'Calculée par ton serveur musX : rien ne sort de chez toi.',
          'Computed by your musX server: nothing leaves your home.',
        )}
      </p>
    </div>
  )
}
