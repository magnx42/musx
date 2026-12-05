import { CircleAlert, CircleCheck, Copy, RotateCcw } from 'lucide-react'

import { t } from '@/lib/i18n'
import { useClearFinished, useDownloads, useRetryDownload } from '@/lib/queries'
import type { Job } from '@/lib/types'
import { toast } from '@/stores/toasts'
import { Cover, EmptyState, GhostButton, IconButton, Skeleton } from '@/ui/primitives'

const STATUS_LABEL: Record<Job['status'], string> = {
  queued: t('En file', 'Queued'),
  downloading: t('Téléchargement', 'Downloading'),
  processing: t('Traitement', 'Processing'),
  done: t('Terminé', 'Done'),
  duplicate: t('Déjà présent', 'Already in library'),
  error: t('Échec', 'Failed'),
}

export function DownloadsPage() {
  const downloads = useDownloads()
  const clear = useClearFinished()
  const jobs = downloads.data ?? []
  const active = jobs.filter((j) => ['queued', 'downloading', 'processing'].includes(j.status))
  const finished = jobs.filter((j) => !active.includes(j))

  return (
    <section className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
            {t('Téléchargements', 'Downloads')}
          </h1>
          <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
            {active.length
              ? t(`${active.length} en cours`, `${active.length} in progress`)
              : t('Aucun téléchargement en cours', 'No downloads in progress')}
          </p>
        </div>
        {finished.length > 0 && (
          <GhostButton
            onClick={() => {
              clear.mutate()
            }}
            disabled={clear.isPending}
          >
            {t('Vider l’historique', 'Clear history')}
          </GhostButton>
        )}
      </header>

      {downloads.isPending && (
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      )}

      {downloads.data && jobs.length === 0 && (
        <EmptyState
          title={t('Rien en file', 'Nothing queued')}
          body={t(
            'Lance un téléchargement depuis la recherche ou importe une liste.',
            'Start a download from search or import a list.',
          )}
        />
      )}

      {active.length > 0 && <JobList title={t('En cours', 'In progress')} jobs={active} />}
      {finished.length > 0 && <JobList title={t('Historique', 'History')} jobs={finished} />}
    </section>
  )
}

function JobList({ title, jobs }: { title: string; jobs: Job[] }) {
  return (
    <div>
      <h2 className="mb-3 text-sm font-medium tracking-wide text-[var(--color-fg-muted)] uppercase">
        {title}
      </h2>
      <ul className="space-y-1.5">
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} />
        ))}
      </ul>
    </div>
  )
}

function JobRow({ job }: { job: Job }) {
  const retry = useRetryDownload()
  const running = ['queued', 'downloading', 'processing'].includes(job.status)
  const percent = Math.round(job.progress * 100)

  return (
    <li className="glass flex items-center gap-3 rounded-2xl p-3">
      <Cover src={job.thumbnail} className="size-12" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{job.title}</p>
        <p className="truncate text-sm text-[var(--color-fg-muted)]">
          {job.artist ?? job.youtube_id}
          <span aria-hidden="true"> · </span>
          <span className={job.status === 'error' ? 'text-[var(--color-danger)]' : ''}>
            {STATUS_LABEL[job.status]}
            {running && job.status !== 'queued' ? t(` ${percent} %`, ` ${percent}%`) : ''}
          </span>
        </p>
        {running && (
          <div
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t(`Progression de ${job.title}`, `${job.title} progress`)}
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"
          >
            <div
              className="progress-fill h-full rounded-full"
              style={{ width: `${Math.max(percent, 3)}%` }}
            />
          </div>
        )}
        {job.error && (
          <p
            className={`mt-1 text-xs ${job.status === 'error' ? 'text-[var(--color-danger)]' : 'text-amber-200'}`}
          >
            {job.error}
          </p>
        )}
      </div>
      {job.status === 'done' && (
        <CircleCheck aria-label={t('Terminé', 'Done')} className="mx-3 size-5 text-emerald-300" />
      )}
      {job.status === 'duplicate' && (
        <Copy
          aria-label={t('Déjà présent', 'Already in library')}
          className="mx-3 size-5 text-[var(--color-fg-muted)]"
        />
      )}
      {job.status === 'error' &&
        (job.youtube_id ? (
          <IconButton
            label={t('Réessayer', 'Retry')}
            disabled={retry.isPending}
            onClick={() => {
              retry.mutate(job.id, {
                onError: (e) => {
                  toast.error(e.message)
                },
              })
            }}
          >
            <RotateCcw className="size-5" />
          </IconButton>
        ) : (
          <CircleAlert aria-label={t('Échec', 'Failed')} className="mx-3 size-5 text-[var(--color-danger)]" />
        ))}
    </li>
  )
}
