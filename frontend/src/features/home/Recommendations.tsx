import { LoaderCircle, Play, Sparkles } from 'lucide-react'
import { useState } from 'react'

import { remote, useRemote, type RemoteTarget } from '@/audio/remote'
import { useTrackState } from '@/features/player/usePlayState'
import { RemoteActions } from '@/features/search/RemoteActions'
import { t } from '@/lib/i18n'
import { useRecommendations } from '@/lib/queries'
import type { Recommendation } from '@/lib/types'
import { Cover, Skeleton } from '@/ui/primitives'
import { useLongPress } from '@/ui/useLongPress'

/**
 * « Recommandé pour toi » : sons similaires aux écoutes des 30 derniers jours, téléchargés ou
 * non (D-032). Toucher lance (téléchargement ~10 s puis lecture), appui long : menu complet.
 */
export function Recommendations() {
  const recos = useRecommendations()
  const [menu, setMenu] = useState<RemoteTarget | null>(null)
  if (recos.isError || (recos.data && recos.data.length === 0)) return null

  return (
    <section aria-label={t('Recommandé pour toi', 'Recommended for you')} className="rise-in">
      <div className="mb-4 flex items-baseline gap-2">
        <h2 className="display text-[1.75rem] md:text-4xl">
          {t('Recommandé pour toi', 'Recommended for you')}
        </h2>
        <Sparkles aria-hidden="true" className="size-5 text-[var(--color-pink-300)]" />
      </div>
      <ul className="-mx-3 flex snap-x gap-4 overflow-x-auto px-3 pb-2 [scrollbar-width:none] md:-mx-4 md:px-4 [&::-webkit-scrollbar]:hidden">
        {recos.isPending
          ? Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="w-40 shrink-0 md:w-48">
                <Skeleton className="aspect-square w-full" />
              </li>
            ))
          : recos.data.map((reco, i) => (
              <RecoCard key={reco.youtube_id} reco={reco} order={i} onMenu={setMenu} />
            ))}
      </ul>
      <RemoteActions
        target={menu}
        onClose={() => {
          setMenu(null)
        }}
      />
    </section>
  )
}

function RecoCard({
  reco,
  order,
  onMenu,
}: {
  reco: Recommendation
  order: number
  onMenu: (target: RemoteTarget) => void
}) {
  const target: RemoteTarget = { song: reco, trackId: reco.track?.id ?? null }
  const pending = useRemote((s) => s.pending[reco.youtube_id])
  const { playing } = useTrackState(reco.track?.id ?? -1)
  const longPress = useLongPress(() => {
    onMenu(target)
  })
  const cover = reco.track?.cover_url ?? reco.thumbnail

  return (
    <li className="rise-in w-40 shrink-0 snap-start md:w-48" style={{ ['--i' as string]: order }}>
      <button
        type="button"
        {...longPress}
        onClick={() => {
          remote(target, { kind: 'play' })
        }}
        aria-label={t(`Lire ${reco.title}`, `Play ${reco.title}`)}
        className="press focus-card group block w-full text-left"
      >
        <span className="relative block">
          <Cover
            src={cover}
            rounded="rounded-[1.25rem]"
            className="focus-target aspect-square w-full shadow-xl shadow-black/40 transition-transform duration-300 group-hover:-translate-y-1"
          />
          {pending ? (
            <span className="absolute inset-0 grid place-items-center rounded-[1.25rem] bg-black/55 font-mono text-sm tabular-nums">
              <span className="flex items-center gap-1.5">
                <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                {t(`${Math.round(pending.progress * 100)} %`, `${Math.round(pending.progress * 100)}%`)}
              </span>
            </span>
          ) : (
            <span
              className={`absolute right-2 bottom-2 grid size-11 place-items-center rounded-full bg-[var(--color-accent)] shadow-lg transition-[opacity,transform] duration-200 group-hover:translate-y-0 group-hover:opacity-100 ${
                playing ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0'
              }`}
            >
              <Play className="size-5 translate-x-px fill-white text-white" />
            </span>
          )}
        </span>
        <span className="mt-2 block truncate font-medium">{reco.title}</span>
        <span className="block truncate text-sm text-[var(--color-fg-muted)]">{reco.artists.join(', ')}</span>
        <span className="mt-0.5 block truncate text-xs text-[var(--color-fg-muted)]/80">
          {t(`Parce que tu écoutes ${reco.because}`, `Because you listen to ${reco.because}`)}
        </span>
      </button>
    </li>
  )
}
