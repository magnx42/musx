import { Dices } from 'lucide-react'

import { remote } from '@/audio/remote'
import { t } from '@/lib/i18n'
import { useRecommendations } from '@/lib/queries'
import { toast } from '@/stores/toasts'

/**
 * « Découvrir » : un son au hasard parmi les recommandations (jamais écoutées ce mois-ci), de
 * préférence déjà téléchargé (démarrage instantané) ; la radio enchaîne ensuite des similaires.
 */
export function DiscoverButton() {
  const recos = useRecommendations()
  const list = recos.data ?? []

  return (
    <button
      type="button"
      disabled={recos.isPending}
      onClick={() => {
        const ready = list.filter((r) => r.track)
        const pool = ready.length ? ready : list
        const pick = pool[Math.floor(Math.random() * pool.length)]
        if (!pick) {
          toast.info(
            t(
              'Écoute quelques morceaux : la découverte s’appuie sur tes écoutes',
              'Listen to a few tracks first: discovery is based on what you play',
            ),
          )
          return
        }
        toast.info(
          t(
            `Découverte : ${pick.title} · ${pick.artists.join(', ')}`,
            `Discovery: ${pick.title} · ${pick.artists.join(', ')}`,
          ),
        )
        remote({ song: pick, trackId: pick.track?.id ?? null }, { kind: 'play' })
      }}
      className="press group flex h-12 items-center gap-2 rounded-[var(--radius-pill)] bg-gradient-to-r from-[var(--color-violet-600)] via-[var(--color-magenta-500)] to-[var(--color-pink-300)] px-5 font-medium text-white shadow-lg shadow-[oklch(0.581_0.237_334.7/0.35)] disabled:opacity-60"
    >
      <Dices
        aria-hidden="true"
        className="size-5 transition-transform duration-500 group-hover:rotate-180 motion-reduce:transition-none"
      />
      {t('Découvrir', 'Discover')}
    </button>
  )
}
