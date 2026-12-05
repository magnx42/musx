import { Pause, Play } from 'lucide-react'

import { player } from '@/audio/controller'
import { t } from '@/lib/i18n'
import type { Track } from '@/lib/types'
import { PrimaryButton } from '@/ui/primitives'

import { useSourceState } from './usePlayState'

/** « Tout lire » d'une playlist / des Favoris ; devient Pause / Reprendre quand c'est elle qui joue. */
export function PlayAllButton({ context, tracks }: { context: string; tracks: Track[] }) {
  const { active, playing } = useSourceState(context)
  return (
    <PrimaryButton onClick={() => void player.playOrToggle(context, () => tracks)}>
      {playing ? (
        <Pause aria-hidden="true" className="size-4 fill-current" />
      ) : (
        <Play aria-hidden="true" className="size-4 fill-current" />
      )}
      {playing ? t('Pause', 'Pause') : active ? t('Reprendre', 'Resume') : t('Tout lire', 'Play all')}
    </PrimaryButton>
  )
}
