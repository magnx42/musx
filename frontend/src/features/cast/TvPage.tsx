import { useQueryClient } from '@tanstack/react-query'
import { Tv } from 'lucide-react'
import { useEffect, useState } from 'react'

import { startReceiver, useCast } from '@/audio/cast'
import { setKaraoke } from '@/audio/karaoke'
import { player } from '@/audio/controller'
import { ME_KEY, useMe } from '@/features/auth/auth'
import { SeekBar, TransportButtons } from '@/features/player/Controls'
import { KaraokePanel } from '@/features/player/KaraokePanel'
import { LyricsPanel } from '@/features/player/LyricsPanel'
import { usePlayerRuntime } from '@/features/player/usePlayerRuntime'
import { api } from '@/lib/api'
import { reportToServer } from '@/lib/clientLog'
import { t } from '@/lib/i18n'
import { useServerEvents } from '@/lib/events'
import { currentTrack, setPersistInterval, usePlayer } from '@/stores/player'
import { Logo, Wordmark } from '@/ui/Logo'
import { Cover } from '@/ui/primitives'

import { TvBackdrop } from './TvBackdrop'

/**
 * musX sur la télé (D-041) : `/tv` dans le navigateur de la télé. Sans compte : un code à
 * 6 chiffres à saisir sur le téléphone (Diffuser → Ajouter une télé). Ensuite la télé joue le
 * son (automix compris) avec le design du lecteur, pilotée depuis le téléphone.
 */
/**
 * Télé : lecture par extraits via Web Audio plutôt que par l'élément <audio>, qui ne charge rien sur
 * certains navigateurs de télé (D-055). Choisi au chargement du module, avant tout son.
 */
try {
  player.useBufferPlayback()
} catch (error) {
  reportToServer('error', 'télé : mode de lecture par extraits impossible', { error: String(error) })
}

export function TvPage() {
  const me = useMe()
  if (me.isPending) return <div className="ambient min-h-dvh" aria-busy="true" />
  return me.data ? <Receiver /> : <Pairing />
}

function Pairing() {
  const client = useQueryClient()
  const [pair, setPair] = useState<{ pair_id: string; code: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    let timer: number | undefined
    const start = async () => {
      try {
        const next = await api.post<{ pair_id: string; code: string }>('/api/cast/pair')
        if (!alive) return
        setPair(next)
        setError(null)
        const poll = async () => {
          const { status } = await api.get<{ status: string }>(`/api/cast/pair/${next.pair_id}`)
          if (!alive) return
          if (status === 'paired') {
            void client.invalidateQueries({ queryKey: ME_KEY })
          } else if (status === 'expired') {
            void start()
          } else {
            timer = window.setTimeout(() => void poll().catch(() => undefined), 2000)
          }
        }
        timer = window.setTimeout(() => void poll().catch(() => undefined), 2000)
      } catch (e) {
        if (!alive) return
        setError(e instanceof Error ? e.message : String(e))
        // Réseau coupé, serveur qui redémarre : on réessaie seul (une télé n'a pas de clavier).
        timer = window.setTimeout(() => void start(), 5000)
      }
    }
    void start()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [client])

  return (
    <main className="ambient grid min-h-dvh place-items-center p-12 text-center">
      <div className="space-y-10">
        <div className="flex items-center justify-center gap-4">
          <Logo className="size-20" />
          <Wordmark className="text-7xl" />
        </div>
        <p className="text-3xl text-[var(--color-fg-muted)]">
          {t('Sur ton téléphone : lecteur → ', 'On your phone: player → ')}
          <span className="text-[var(--color-fg)]">{t('Diffuser', 'Cast')}</span>
          {t(' → Ajouter une télé', ' → Add a TV')}
        </p>
        <p
          aria-label={t('Code de jumelage', 'Pairing code')}
          className="font-mono text-[9rem] leading-none font-semibold tracking-[0.25em] text-[var(--color-fg)]"
        >
          {pair ? pair.code : '······'}
        </p>
        {error && <p className="text-xl text-[var(--color-danger)]">{error}</p>}
        <p className="text-xl text-[var(--color-fg-muted)]">
          {t('Le code change toutes les 10 minutes.', 'The code changes every 10 minutes.')}
        </p>
      </div>
    </main>
  )
}

function Receiver() {
  const [name, setName] = useState(() => localStorage.getItem('musx-tv-name') ?? t('Télé', 'TV'))
  const [started, setStarted] = useState(false)
  useServerEvents(true)
  // Pas de reprise ni d'enregistrement de l'état du compte : la télé obéit au téléphone.
  usePlayerRuntime(true, { serverSync: false })
  // Processeur de télé : ne pas réécrire toute la file à chaque avancée du curseur (4 fois / s).
  useEffect(() => {
    setPersistInterval(10_000)
    return () => {
      setPersistInterval(0)
    }
  }, [])

  useEffect(() => {
    if (!started) return
    return startReceiver(name)
  }, [started, name])

  if (!started) {
    return (
      <main className="ambient grid min-h-dvh place-items-center p-12 text-center">
        <form
          className="space-y-8"
          onSubmit={(e) => {
            e.preventDefault()
            // Dans le geste (touche OK de la télécommande) : le navigateur autorise le son.
            player.unlockAudio()
            localStorage.setItem('musx-tv-name', name.trim() || t('Télé', 'TV'))
            setStarted(true)
          }}
        >
          <Logo className="mx-auto size-24" />
          <h1 className="display text-6xl">{t('Prête à diffuser', 'Ready to cast')}</h1>
          <label className="block text-2xl text-[var(--color-fg-muted)]">
            {t('Nom de cette télé', 'Name of this TV')}
            <input
              value={name}
              maxLength={40}
              onChange={(e) => {
                setName(e.target.value)
              }}
              className="mt-3 block w-full rounded-2xl bg-white/8 px-6 py-4 text-center text-3xl text-[var(--color-fg)]"
            />
          </label>
          {/* Le navigateur exige une action avant de jouer du son : la touche OK suffit. */}
          <button
            type="submit"
            autoFocus
            className="press rounded-[var(--radius-pill)] bg-[var(--color-accent)] px-12 py-6 text-3xl font-semibold text-white focus-visible:ring-4 focus-visible:ring-white"
          >
            {t('Activer le son', 'Enable sound')}
          </button>
        </form>
      </main>
    )
  }
  return <TvPlayer name={name} />
}

function TvPlayer({ name }: { name: string }) {
  const track = usePlayer((s) => currentTrack(s))
  const queue = usePlayer((s) => s.queue)
  const index = usePlayer((s) => s.index)
  const view = useCast((s) => s.view)
  // Affichage karaoké choisi depuis la télécommande : l'instrumental joue (voix retirée), il se
  // prépare sur le serveur s'il n'existe pas encore (D-050) ; les autres affichages remettent la voix.
  useEffect(() => {
    setKaraoke(view === 'karaoke')
  }, [view])

  if (!track) {
    return (
      <main className="ambient grid min-h-dvh place-items-center p-12 text-center">
        <div className="space-y-6">
          <Logo className="mx-auto size-28" />
          <p className="display text-6xl">{name}</p>
          <p className="flex items-center justify-center gap-3 text-2xl text-[var(--color-fg-muted)]">
            <Tv aria-hidden="true" className="size-7" />
            {t(`Sur ton téléphone : Diffuser → ${name}`, `On your phone: Cast → ${name}`)}
          </p>
        </div>
      </main>
    )
  }

  const upNext = queue.slice(index + 1, index + 7)
  return (
    <main className="fixed inset-0 overflow-hidden">
      <TvBackdrop track={track} />
      <div
        className={`relative grid h-full gap-[5vw] px-[6vw] py-[6vh] ${
          view === 'cover'
            ? 'grid-cols-1 place-items-center'
            : 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center'
        }`}
      >
        <section className="flex min-w-0 flex-col items-center gap-[3vh] text-center">
          <Cover
            key={track.id}
            src={track.cover_large_url ?? track.cover_url}
            rounded="rounded-[2.5rem]"
            className="cover-in aspect-square w-[min(52vh,38vw)] shadow-2xl shadow-black/60"
          />
          <div className="w-full max-w-[44vw] min-w-0">
            <h1 className="display truncate text-[clamp(2.5rem,4.2vw,5.5rem)] leading-tight">
              {track.title}
            </h1>
            <p className="mt-1 truncate text-[clamp(1.4rem,2vw,2.4rem)] text-[var(--color-fg-muted)]">
              {track.artist}
              {track.album ? ` · ${track.album}` : ''}
            </p>
          </div>
          {/* Calque à part : le curseur avance 4 fois par seconde sans redessiner le reste. */}
          <div className="w-[min(70vh,44vw)] text-lg will-change-transform">
            <SeekBar />
          </div>
          {/* Utilisable aussi avec les flèches + OK de la télécommande. */}
          <div className="flex items-center gap-4 [&_button]:focus-visible:ring-4 [&_button]:focus-visible:ring-white">
            <TransportButtons size="lg" />
          </div>
        </section>

        {view === 'lyrics' && (
          <section
            aria-label={t('Paroles', 'Lyrics')}
            className="tv-panel h-[80vh] min-w-0 overflow-hidden rounded-[2rem]"
          >
            <LyricsPanel large />
          </section>
        )}
        {view === 'karaoke' && (
          <section
            aria-label={t('Karaoké', 'Karaoke')}
            className="tv-panel h-[80vh] min-w-0 overflow-hidden rounded-[2rem]"
          >
            <KaraokePanel />
          </section>
        )}
        {view === 'queue' && (
          <section aria-label={t('À suivre', 'Up next')} className="tv-panel min-w-0 rounded-[2rem] p-[2vw]">
            <h2 className="mb-[2vh] text-[clamp(1.5rem,2vw,2.5rem)] font-semibold">
              {t('À suivre', 'Up next')}
            </h2>
            <ol className="space-y-[1.6vh]">
              {upNext.map((item) => (
                <li key={item.uid} className="flex items-center gap-[1.4vw]">
                  <Cover
                    src={item.track.cover_small_url ?? item.track.cover_url}
                    className="size-[7vh] shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-[clamp(1.2rem,1.6vw,2rem)] font-medium">
                      {item.track.title}
                    </span>
                    <span className="block truncate text-[clamp(1rem,1.2vw,1.5rem)] text-[var(--color-fg-muted)]">
                      {item.track.artist}
                    </span>
                  </span>
                </li>
              ))}
              {upNext.length === 0 && (
                <li className="text-2xl text-[var(--color-fg-muted)]">
                  {t('Rien après ce morceau.', 'Nothing after this track.')}
                </li>
              )}
            </ol>
          </section>
        )}
      </div>
      <p className="absolute right-[3vw] bottom-[3vh] flex items-center gap-2 text-lg text-[var(--color-fg-muted)]">
        <Tv aria-hidden="true" className="size-5" />
        {name}
      </p>
    </main>
  )
}
