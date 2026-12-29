import { useQuery } from '@tanstack/react-query'
import { LoaderCircle, Mic, MicOff } from 'lucide-react'
import { useMemo } from 'react'

import { setKaraoke, useKaraoke } from '@/audio/karaoke'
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

/**
 * Karaoké (D-050) : l'instrumental joue (voix retirée), la ligne en cours en très grand se
 * remplit de couleur au fil du chant, la suivante s'annonce dessous. Ouvrir le panneau active le
 * mode, le quitter le coupe (le lecteur plein écran s'en charge : ce panneau peut être monté deux
 * fois, colonne mobile et colonne PC).
 */
export function KaraokePanel() {
  const track = usePlayer((s) => currentTrack(s))
  const on = useKaraoke((s) => s.on)
  const pending = useKaraoke((s) => (track ? s.pending.includes(track.id) : false))
  const lyrics = useQuery({
    queryKey: ['lyrics', track?.id],
    queryFn: () => api.get<LyricsResponse>(`/api/tracks/${String(track?.id)}/lyrics`),
    enabled: track !== null,
    staleTime: Infinity,
  })
  const synced = lyrics.data?.synced ?? null
  const lines = useMemo(() => (synced ? parseLrc(synced) : []), [synced])
  const index = usePlayer((s) => activeLine(lines, s.position + 0.2))
  const current = lines[index]
  const next = lines[index + 1]
  const ready = Boolean(track?.karaoke_url)
  return (
    <div className="relative flex size-full flex-col justify-center gap-6 overflow-hidden p-6 text-center md:p-10">
      <div className="absolute inset-x-0 top-4 flex justify-center">
        <button
          type="button"
          onClick={() => {
            setKaraoke(!on)
          }}
          className="press flex h-10 items-center gap-2 rounded-[var(--radius-pill)] bg-white/10 px-4 text-sm"
        >
          {!on ? (
            <>
              <Mic aria-hidden="true" className="size-4" />
              {t('Voix d’origine · retirer la voix', 'Original vocals · remove vocals')}
            </>
          ) : ready ? (
            <>
              <MicOff aria-hidden="true" className="size-4 text-[var(--color-pink-300)]" />
              {t('Voix retirée · remettre la voix', 'Vocals removed · restore vocals')}
            </>
          ) : (
            <>
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
              {pending
                ? t('Préparation de l’instrumental… (1 à 3 min)', 'Preparing the instrumental… (1 to 3 min)')
                : t('Instrumental indisponible', 'Instrumental unavailable')}
            </>
          )}
        </button>
      </div>
      {lyrics.isPending ? (
        <p className="text-[var(--color-fg-muted)]">{t('Recherche des paroles…', 'Looking for lyrics…')}</p>
      ) : lines.length === 0 ? (
        <p className="text-lg text-[var(--color-fg-muted)]">
          {lyrics.data?.instrumental
            ? t('Morceau instrumental.', 'Instrumental track.')
            : t(
                'Pas de paroles synchronisées pour ce morceau : le karaoké joue l’instrumental seul.',
                'No synced lyrics for this track: karaoke plays the instrumental only.',
              )}
        </p>
      ) : (
        <>
          <KaraokeLine
            key={index}
            text={current?.text || '♪'}
            from={current?.time ?? null}
            to={next?.time ?? null}
          />
          <p className="text-[clamp(1.1rem,2.4vw,1.75rem)] font-semibold text-[var(--color-fg-muted)] opacity-70">
            {next?.text ?? ''}
          </p>
        </>
      )}
    </div>
  )
}

/**
 * Ligne chantée, seule à suivre la position. Remplissage : du début de la ligne au début de la
 * suivante (pas de minutage mot à mot dans les paroles LRC : on suit la ligne entière).
 */
function KaraokeLine({ text, from, to }: { text: string; from: number | null; to: number | null }) {
  const fill = usePlayer((s) => {
    if (from === null || to === null) return 0
    const progress = Math.min(1, Math.max(0, (s.position - from) / Math.max(0.5, to - from)))
    return Math.round(progress * 1000) / 10
  })
  return (
    <p
      aria-live="polite"
      className="karaoke-line display text-[clamp(2rem,6vw,4.5rem)] leading-[1.05]"
      style={{ ['--fill' as string]: `${String(fill)}%` }}
    >
      {text}
    </p>
  )
}
