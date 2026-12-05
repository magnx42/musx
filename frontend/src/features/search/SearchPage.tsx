import { Check, LoaderCircle, MoreHorizontal, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'

import { formatDuration } from '@/lib/format'
import { remote, useRemote, type RemoteTarget } from '@/audio/remote'
import { t } from '@/lib/i18n'
import { useDownloads, useSearch } from '@/lib/queries'
import type { Job, SearchResult } from '@/lib/types'
import { Cover, EmptyState, FlagBadge, IconButton, KindBadge, Skeleton, inputClass } from '@/ui/primitives'
import { useLongPress } from '@/ui/useLongPress'

import { RemoteActions } from './RemoteActions'

const DEBOUNCE_MS = 450

export function SearchPage() {
  const [params, setParams] = useSearchParams()
  const urlQuery = params.get('q') ?? ''
  const [input, setInput] = useState(urlQuery)
  const field = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)

  // L'URL porte la requête (partage, retour arrière) ; on attend une pause de frappe.
  useEffect(() => {
    const handle = window.setTimeout(() => {
      const next = input.trim()
      if (next !== urlQuery) setParams(next ? { q: next } : {}, { replace: true })
    }, DEBOUNCE_MS)
    return () => {
      window.clearTimeout(handle)
    }
  }, [input, urlQuery, setParams])

  // Nouvelle recherche alors qu'on avait défilé : on revient au début des résultats, juste sous
  // la barre (qui reste à sa place, collée en haut) plutôt qu'au milieu de la nouvelle liste.
  useEffect(() => {
    const element = form.current
    const section = element?.parentElement
    if (!element || !section) return
    const stuckAt = Number.parseFloat(getComputedStyle(element).top) || 0
    const resultsStart = section.getBoundingClientRect().top + window.scrollY - stuckAt
    if (window.scrollY > resultsStart) window.scrollTo({ top: resultsStart })
  }, [urlQuery])

  const search = useSearch(urlQuery)
  const [menu, setMenu] = useState<RemoteTarget | null>(null)
  const downloads = useDownloads()
  const jobsByVideo = useMemo(() => {
    const map = new Map<string, Job>()
    for (const job of downloads.data ?? []) if (!map.has(job.youtube_id)) map.set(job.youtube_id, job)
    return map
  }, [downloads.data])

  return (
    <section className="space-y-6">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          const next = input.trim()
          setParams(next ? { q: next } : {}, { replace: true })
        }}
        ref={form}
        // Collée en haut : on défile dans les résultats et on retape sans que la barre bouge.
        className="sticky top-[var(--edge-top)] z-20 md:top-4"
      >
        <label htmlFor="search-input" className="sr-only">
          {t('Rechercher un titre, un artiste', 'Search for a track or an artist')}
        </label>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-4 z-10 size-5 -translate-y-1/2 text-[var(--color-fg-muted)]"
        />
        <input
          ref={field}
          id="search-input"
          type="search"
          autoFocus
          autoComplete="off"
          enterKeyHint="search"
          placeholder={t('Titre, artiste, album…', 'Title, artist, album…')}
          value={input}
          onChange={(e) => {
            setInput(e.target.value)
          }}
          // La croix native de Safari/Chrome est masquée : la nôtre est visible et tactile (44 px).
          className={`${inputClass} glass h-14 pr-14 pl-12 text-base [&::-webkit-search-cancel-button]:appearance-none`}
        />
        {input && (
          <button
            type="button"
            aria-label={t('Effacer la recherche', 'Clear search')}
            onClick={() => {
              setInput('')
              setParams({}, { replace: true })
              field.current?.focus()
            }}
            className="press absolute top-1/2 right-1.5 z-10 grid size-11 -translate-y-1/2 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-white/10 hover:text-[var(--color-fg)]"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        )}
      </form>

      {!urlQuery && (
        <EmptyState
          title={t('Cherche un morceau', 'Search for a track')}
          body={t(
            "Résultats YouTube Music en priorité : l'audio officiel passe devant les clips et les versions live.",
            'YouTube Music results first: official audio ranks above music videos and live versions.',
          )}
        />
      )}

      {urlQuery && search.isPending && (
        <ul
          className="space-y-2"
          aria-busy="true"
          aria-label={t('Chargement des résultats', 'Loading results')}
        >
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="flex items-center gap-4 rounded-2xl p-3">
              <Skeleton className="size-16" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </li>
          ))}
        </ul>
      )}

      {search.error && (
        <p role="alert" className="glass rounded-2xl p-4 text-sm text-[var(--color-danger)]">
          {search.error.message}
        </p>
      )}

      {search.data && search.data.length === 0 && (
        <EmptyState
          title={t('Aucun résultat', 'No results')}
          body={t(`Rien trouvé pour « ${urlQuery} ».`, `Nothing found for “${urlQuery}”.`)}
        />
      )}

      {search.data && search.data.length > 0 && (
        <ul className={`space-y-1.5 transition-opacity ${search.isPlaceholderData ? 'opacity-60' : ''}`}>
          {search.data.map((result) => (
            <ResultRow
              key={result.youtube_id}
              result={result}
              job={jobsByVideo.get(result.youtube_id)}
              onMenu={setMenu}
            />
          ))}
        </ul>
      )}
      <RemoteActions
        target={menu}
        onClose={() => {
          setMenu(null)
        }}
      />
    </section>
  )
}

function ResultRow({
  result,
  job,
  onMenu,
}: {
  result: SearchResult
  job: Job | undefined
  onMenu: (target: RemoteTarget) => void
}) {
  const pending = useRemote((s) => s.pending[result.youtube_id])
  const trackId =
    result.track_id ?? (job?.status === 'done' || job?.status === 'duplicate' ? job.track_id : null)
  const target: RemoteTarget = { song: result, trackId }
  const longPress = useLongPress(() => {
    onMenu(target)
  })
  const subtitle = [result.artists.join(', '), result.album].filter(Boolean).join(' · ')
  const downloading =
    pending !== undefined ||
    (job !== undefined && ['queued', 'downloading', 'processing'].includes(job.status))
  const progress = pending?.progress ?? job?.progress ?? 0

  return (
    <li className="group flex items-center gap-1 rounded-2xl transition-colors hover:bg-white/5">
      {/* Toute la ligne : lire (télécharge d'abord si besoin, ~10 s, puis joue). */}
      <button
        type="button"
        {...longPress}
        onClick={() => {
          remote(target, { kind: 'play' })
        }}
        aria-label={t(`Lire ${result.title}`, `Play ${result.title}`)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-2 text-left md:gap-4 md:p-3"
      >
        <Cover src={result.thumbnail} className="size-14 md:size-16" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{result.title}</span>
          <span className="block truncate text-sm text-[var(--color-fg-muted)]">
            {subtitle || t('Artiste inconnu', 'Unknown artist')}
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <KindBadge kind={result.kind} />
            {result.flags.map((flag) => (
              <FlagBadge key={flag} label={flag} />
            ))}
            <span className="font-mono text-xs text-[var(--color-fg-muted)] tabular-nums">
              {formatDuration(result.duration_s)}
            </span>
          </span>
        </span>
        {downloading ? (
          <span
            className="flex h-11 min-w-11 items-center justify-center gap-1.5 px-1 font-mono text-xs text-[var(--color-pink-300)] tabular-nums"
            aria-label={t(
              `Préparation ${String(Math.round(progress * 100))} %`,
              `Preparing ${String(Math.round(progress * 100))}%`,
            )}
          >
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
            {Math.round(progress * 100)}%
          </span>
        ) : trackId !== null ? (
          <span
            className="grid size-8 place-items-center text-emerald-300"
            aria-label={t('Dans la bibliothèque', 'In library')}
          >
            <Check className="size-4" />
          </span>
        ) : null}
      </button>
      <IconButton
        label={t(`Actions pour ${result.title}`, `Actions for ${result.title}`)}
        onClick={() => {
          onMenu(target)
        }}
      >
        <MoreHorizontal className="size-5" />
      </IconButton>
    </li>
  )
}
