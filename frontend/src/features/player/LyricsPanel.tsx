import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'

import { player } from '@/audio/controller'
import { api } from '@/lib/api'
import { t } from '@/lib/i18n'
import { activeLine, parseLrc } from '@/lib/lrc'
import { currentTrack, usePlayer } from '@/stores/player'

interface LyricsResponse {
  found: boolean
  synced: string | null
  plain: string | null
  instrumental: boolean
}

/** Paroles synchronisées (LRCLIB) : lecteur plein écran et télé. `large` : lecture à distance. */
export function LyricsPanel({ large = false }: { large?: boolean }) {
  const track = usePlayer((s) => currentTrack(s))
  const lyrics = useQuery({
    queryKey: ['lyrics', track?.id],
    queryFn: () => api.get<LyricsResponse>(`/api/tracks/${String(track?.id)}/lyrics`),
    enabled: track !== null,
    staleTime: Infinity,
  })
  const synced = lyrics.data?.synced ?? null
  const lines = useMemo(() => (synced ? parseLrc(synced) : []), [synced])
  // La ligne, pas la position : la liste ne se redessine qu'au changement de ligne.
  const active = usePlayer((s) => activeLine(lines, s.position + 0.25))
  const listRef = useRef<HTMLOListElement>(null)

  useEffect(() => {
    // Défile la liste des paroles seule (pas scrollIntoView : il fait aussi défiler le lecteur
    // plein écran et la page, qui remontaient hors de l'écran avec le bouton « Réduire »).
    const list = listRef.current
    const element = list?.querySelector<HTMLElement>(`[data-line="${String(active)}"]`)
    if (!list || !element) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    list.scrollTo({
      top: element.offsetTop - list.clientHeight / 2 + element.offsetHeight / 2,
      behavior: reduce ? 'auto' : 'smooth',
    })
  }, [active])

  const message = (text: string) => (
    <p className="grid size-full place-items-center p-8 text-center text-[var(--color-fg-muted)]">{text}</p>
  )
  if (lyrics.isPending) return message(t('Recherche des paroles…', 'Looking for lyrics…'))
  if (lyrics.isError)
    return message(t('Paroles indisponibles pour le moment.', 'Lyrics unavailable right now.'))
  if (!lyrics.data.found) return message(t('Pas de paroles pour ce morceau.', 'No lyrics for this track.'))
  if (lyrics.data.instrumental) return message(t('Morceau instrumental.', 'Instrumental track.'))

  if (lines.length === 0) {
    return (
      <div className="size-full overflow-y-auto p-6 text-lg leading-relaxed whitespace-pre-line text-[var(--color-fg-muted)]">
        {lyrics.data.plain}
      </div>
    )
  }
  return (
    <ol
      ref={listRef}
      className={`relative size-full overflow-y-auto px-6 py-[40%] leading-snug font-semibold ${
        large ? 'text-4xl leading-tight' : 'text-xl md:text-2xl'
      }`}
    >
      {lines.map((line, i) => (
        <li key={`${String(line.time)}-${String(i)}`} data-line={i}>
          <button
            type="button"
            onClick={() => {
              player.seek(line.time)
            }}
            className={`w-full py-2 text-left transition-[color,opacity] duration-300 ${
              i === active
                ? 'text-[var(--color-fg)]'
                : 'text-[var(--color-fg-muted)] opacity-50 hover:opacity-80'
            }`}
          >
            {line.text || '♪'}
          </button>
        </li>
      ))}
    </ol>
  )
}
