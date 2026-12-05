import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Star } from 'lucide-react'
import { useRef, useState } from 'react'

import { api, request } from '@/lib/api'
import { toast } from '@/stores/toasts'
import { EmptyState, GhostButton, Skeleton, inputClass } from '@/ui/primitives'
import { t } from '@/lib/i18n'

interface BenchTransition {
  id: string
  audio_url: string
  a: { title: string; artist: string; bpm: number | null; camelot: string | null }
  b: { title: string; artist: string; bpm: number | null; camelot: string | null }
  plan: {
    type: string
    beatmatch: boolean
    tempo_ratio: number
    bars: number
    duration: number
    harmonic: string
    reasons: string[]
  }
  t0: number | null
  trigger_late_ms: number | null
  beats: { median_ms?: number; max_ms?: number; detector_noise_ms?: number | null; error?: string } | null
  engine_phase: { median_ms: number; max_ms: number } | null
  loudness: { dip_db: number; bump_db: number } | null
  true_peak_db: number | null
  silence_ms: number | null
  verdict: string
  problems: string[]
  rating: { rating: number; note: string } | null
}

const n = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined ? '—' : v.toFixed(digits)

/**
 * Banc d'essai : écoute et notation des transitions rendues (bench/render.mjs + report.py).
 * Les métriques disent ce qui est mesurable ; l'oreille juge le reste.
 */
export function TransitionsPage() {
  const list = useQuery({
    queryKey: ['bench'],
    queryFn: () => api.get<BenchTransition[]>('/api/bench/transitions'),
  })

  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
          {t('Banc d’essai des transitions', 'Transition test bench')}
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-[var(--color-fg-muted)]">
          {t(
            'Chaque rendu dure ~40 s : 20 s avant la transition, 20 s après. Le bouton « Aller à la transition » saute 5 s avant. Note chacune : c’est ton oreille qui tranche.',
            'Each render lasts ~40 s: 20 s before the transition, 20 s after. The “Go to transition” button jumps to 5 s before. Rate each one: your ear has the final say.',
          )}
        </p>
      </header>
      {list.isPending && <Skeleton className="h-40" />}
      {list.data?.length === 0 && (
        <EmptyState
          title={t('Aucun rendu', 'No renders')}
          body={t(
            'Lance `make bench` pour générer les transitions et leur rapport.',
            'Run `make bench` to generate the transitions and their report.',
          )}
        />
      )}
      {list.data && list.data.length > 0 && (
        <>
          <p className="text-sm">
            {t(
              `${String(list.data.filter((item) => item.verdict === 'OK').length)} / ${String(list.data.length)} dans les cibles mesurées · ${String(list.data.filter((item) => item.rating).length)} notées`,
              `${String(list.data.filter((item) => item.verdict === 'OK').length)} / ${String(list.data.length)} within measured targets · ${String(list.data.filter((item) => item.rating).length)} rated`,
            )}
          </p>
          <ul className="space-y-3">
            {list.data.map((item) => (
              <TransitionCard key={item.id} item={item} />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function TransitionCard({ item }: { item: BenchTransition }) {
  const audio = useRef<HTMLAudioElement>(null)
  const client = useQueryClient()
  const [rating, setRating] = useState(item.rating?.rating ?? 0)
  const [note, setNote] = useState(item.rating?.note ?? '')
  const save = useMutation({
    mutationFn: () =>
      request(`/api/bench/transitions/${item.id}/rating`, {
        method: 'PUT',
        body: JSON.stringify({ rating, note }),
      }),
    onSuccess: () => {
      toast.success(t('Note enregistrée', 'Rating saved'))
      void client.invalidateQueries({ queryKey: ['bench'] })
    },
    onError: (e) => {
      toast.error(e.message)
    },
  })
  const ok = item.verdict === 'OK'
  const plan = item.plan

  return (
    <li className="glass rounded-[var(--radius-card)] p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-xs text-[var(--color-fg-muted)]">#{item.id.slice(0, 2)}</p>
          <h2 className="font-semibold">
            {item.a.title} <span className="text-[var(--color-fg-muted)]">→</span> {item.b.title}
          </h2>
          <p className="text-sm text-[var(--color-fg-muted)]">
            {n(item.a.bpm, 0)} → {n(item.b.bpm, 0)} BPM · {item.a.camelot ?? '?'} → {item.b.camelot ?? '?'} ·{' '}
            {plan.type}
            {plan.beatmatch ? ` ×${plan.tempo_ratio.toFixed(3)}` : ''} ·{' '}
            {plan.bars ? t(`${String(plan.bars)} mesures · `, `${String(plan.bars)} bars · `) : ''}
            {plan.duration.toFixed(1)} s
          </p>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-xs font-medium ${ok ? 'bg-emerald-400/15 text-emerald-300' : 'bg-amber-400/15 text-amber-200'}`}
        >
          {ok ? t('Dans les cibles', 'Within targets') : t('À revoir', 'Needs work')}
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-xs sm:grid-cols-4">
        <div>
          <dt className="text-[var(--color-fg-muted)]">{t('beats re-détectés', 're-detected beats')}</dt>
          <dd>
            {plan.beatmatch
              ? (item.beats?.error ?? `${n(item.beats?.median_ms)} / ${n(item.beats?.max_ms)} ms`)
              : t('— (pas de beatmatch)', '— (no beatmatch)')}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--color-fg-muted)]">{t('creux / bosse', 'dip / bump')}</dt>
          <dd>
            {n(item.loudness?.dip_db)} / {n(item.loudness?.bump_db)} dB
          </dd>
        </div>
        <div>
          <dt className="text-[var(--color-fg-muted)]">true peak</dt>
          <dd>{n(item.true_peak_db)} dBTP</dd>
        </div>
        <div>
          <dt className="text-[var(--color-fg-muted)]">{t('déclencheur', 'trigger')}</dt>
          <dd>{n(item.trigger_late_ms, 0)} ms</dd>
        </div>
      </dl>
      {item.problems.length > 0 && <p className="mt-2 text-xs text-amber-200">{item.problems.join(' · ')}</p>}
      <p className="mt-1 text-xs text-[var(--color-fg-muted)]">{plan.reasons.join(' · ')}</p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <audio
          ref={audio}
          src={item.audio_url}
          controls
          preload="none"
          className="h-11 w-full sm:w-auto sm:flex-1"
        />
        {item.t0 !== null && (
          <GhostButton
            onClick={() => {
              const el = audio.current
              if (!el) return
              el.currentTime = Math.max(0, (item.t0 ?? 0) - 5)
              void el.play()
            }}
          >
            {t('Aller à la transition', 'Go to transition')}
          </GhostButton>
        )}
      </div>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex" role="radiogroup" aria-label={t('Note de la transition', 'Transition rating')}>
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={rating === value}
              aria-label={t(`${String(value)} sur 5`, `${String(value)} out of 5`)}
              onClick={() => {
                setRating(value)
              }}
              className="grid size-11 place-items-center rounded-full hover:bg-white/8"
            >
              <Star
                className={`size-5 ${value <= rating ? 'fill-[var(--color-pink-300)] text-[var(--color-pink-300)]' : 'text-[var(--color-fg-muted)]'}`}
              />
            </button>
          ))}
        </div>
        <input
          value={note}
          onChange={(e) => {
            setNote(e.target.value)
          }}
          placeholder={t('Ce que tu entends (facultatif)', 'What you hear (optional)')}
          aria-label={t('Commentaire', 'Comment')}
          className={`${inputClass} h-11 flex-1`}
        />
        <GhostButton
          disabled={!rating || save.isPending}
          onClick={() => {
            save.mutate()
          }}
        >
          {t('Enregistrer', 'Save')}
        </GhostButton>
      </div>
    </li>
  )
}
