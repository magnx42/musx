import { Pause, Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { player } from '@/audio/controller'
import { useTrackState } from '@/features/player/usePlayState'
import { formatDuration } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useFriendsListening } from '@/lib/queries'
import type { FriendActivity } from '@/lib/types'
import { Avatar } from '@/ui/Avatar'
import { Cover } from '@/ui/primitives'

import { sinceLabel } from './since'

type Now = NonNullable<FriendActivity['now']>

/** Petites barres « en lecture » (figées si l'utilisateur réduit les animations). */
export function LiveBars({ className = 'h-3' }: { className?: string }) {
  return (
    <span aria-hidden="true" className={`flex items-end gap-[2px] ${className}`}>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="eq-bar w-[3px] rounded-full bg-[var(--color-pink-300)]"
          style={{ animationDelay: `${String(i * 140)}ms` }}
        />
      ))}
    </span>
  )
}

/** Position qui avance toute seule entre deux relectures (le serveur l'envoie à l'instant t). */
function useLivePosition(now: Now): number {
  const [elapsed, setElapsed] = useState(0)
  // Remonté (clé) à chaque nouvel état reçu : `elapsed` repart de 0.
  useEffect(() => {
    if (!now.playing) return
    const started = performance.now()
    const id = window.setInterval(() => {
      setElapsed((performance.now() - started) / 1000)
    }, 1000)
    return () => {
      window.clearInterval(id)
    }
  }, [now])
  return Math.min(now.track.duration_s, now.position + elapsed)
}

function Progress({ now }: { now: Now }) {
  const position = useLivePosition(now)
  const ratio = now.track.duration_s > 0 ? position / now.track.duration_s : 0
  return (
    <div className="mt-3 flex items-center gap-2 text-[11px] text-[var(--color-fg-muted)] tabular-nums">
      <span className="w-8">{formatDuration(position)}</span>
      <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
        <span
          className="block h-full origin-left rounded-full bg-[var(--color-accent)] transition-transform duration-1000 ease-linear motion-reduce:transition-none"
          style={{ transform: `scaleX(${String(Math.min(1, ratio))})` }}
        />
      </span>
      <span className="w-8 text-right">{formatDuration(now.track.duration_s)}</span>
    </div>
  )
}

/** Carte « en ce moment » d'un ami : pochette, morceau, avancement ; toucher = écouter aussi. */
export function ListeningCard({
  activity,
  className = '',
}: {
  activity: FriendActivity
  className?: string
}) {
  const now = activity.now
  const { active: isCurrent, playing: isPlaying } = useTrackState(now?.track.id ?? -1)
  if (!now) return null
  const { track } = now
  const mine = isCurrent && isPlaying
  return (
    <article
      className={`glass relative flex flex-col rounded-[var(--radius-card)] p-3 ${className}`}
      aria-label={t(
        `${activity.user.username} ${now.playing ? 'écoute' : 'a mis en pause'} ${track.title} de ${track.artist}`,
        `${activity.user.username} ${now.playing ? 'is listening to' : 'paused'} ${track.title} by ${track.artist}`,
      )}
    >
      <Link
        to={`/u/${activity.user.username}`}
        className="press -m-1 flex min-h-11 items-center gap-2 rounded-2xl p-1 hover:bg-white/5"
      >
        <Avatar person={activity.user} className="size-7 text-xs" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{activity.user.username}</span>
        {now.playing ? (
          <span className="flex items-center gap-1.5 text-[11px] text-[var(--color-pink-300)]">
            <LiveBars />
            {t('En écoute', 'Listening')}
          </span>
        ) : (
          <span className="text-[11px] text-[var(--color-fg-muted)]">{t('En pause', 'Paused')}</span>
        )}
      </Link>
      <div className="mt-2 flex items-center gap-3">
        <Cover src={track.cover_small_url ?? track.cover_url} className="size-14" rounded="rounded-lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{track.title}</p>
          <p className="truncate text-sm text-[var(--color-fg-muted)]">{track.artist}</p>
        </div>
        <button
          type="button"
          aria-label={
            mine
              ? t('Mettre en pause', 'Pause')
              : t(`Écouter ${track.title} aussi`, `Listen to ${track.title} too`)
          }
          title={mine ? undefined : t('Écouter aussi', 'Listen too')}
          onClick={() => {
            if (isCurrent) void player.toggle()
            else void player.playRadio(track)
          }}
          className="press grid size-11 shrink-0 place-items-center rounded-full bg-white text-black"
        >
          {mine ? (
            <Pause aria-hidden="true" className="size-5" fill="currentColor" />
          ) : (
            <Play aria-hidden="true" className="ml-0.5 size-5" fill="currentColor" />
          )}
        </button>
      </div>
      <Progress key={`${String(track.id)}:${String(now.position)}:${String(now.playing)}`} now={now} />
    </article>
  )
}

/** Une ligne sous le pseudo d'un ami : ce qu'il écoute, ou ce qu'il a écouté en dernier. */
export function ActivityNote({ activity }: { activity: FriendActivity | undefined }) {
  if (!activity) return null
  if (activity.now) {
    const { track, playing } = activity.now
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--color-fg-muted)]">
        {playing ? <LiveBars /> : <Pause aria-hidden="true" className="size-3 shrink-0" />}
        <span className="sr-only">
          {playing ? t('En écoute :', 'Listening:') : t('En pause :', 'Paused:')}
        </span>
        <span className="truncate">
          <span className={playing ? 'text-[var(--color-fg)]' : ''}>{track.title}</span> · {track.artist}
        </span>
      </span>
    )
  }
  if (!activity.last) return null
  return (
    <span className="block truncate text-xs text-[var(--color-fg-muted)]">
      {activity.last.track.title} · {activity.last.track.artist} · {sinceLabel(activity.last.played_at)}
    </span>
  )
}

/** Accueil : ce que les amis écoutent en ce moment (rien s'ils n'écoutent rien). */
export function FriendsListeningShelf() {
  const listening = useFriendsListening()
  const live = (listening.data ?? []).filter((a) => a.now)
  if (live.length === 0) return null
  return (
    <section aria-labelledby="friends-listening" className="rise-in">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 id="friends-listening" className="display text-[1.75rem] md:text-4xl">
          {t('Tes amis écoutent', 'Your friends are listening')}
        </h2>
        <Link to="/friends" className="text-sm text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]">
          {t('Amis', 'Friends')}
        </Link>
      </div>
      <ul className="-mx-3 flex snap-x gap-3 overflow-x-auto px-3 pb-2 [scrollbar-width:none]">
        {live.map((activity) => (
          <li key={activity.user.id} className="w-72 max-w-[85vw] shrink-0 snap-start">
            <ListeningCard activity={activity} className="h-full" />
          </li>
        ))}
      </ul>
    </section>
  )
}
