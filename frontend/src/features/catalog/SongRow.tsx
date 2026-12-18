import { Check, LoaderCircle, MoreHorizontal } from 'lucide-react'

import { remote, useRemote, type RemoteTarget } from '@/audio/remote'
import { formatDuration } from '@/lib/format'
import { t } from '@/lib/i18n'
import type { Suggestion } from '@/lib/types'
import { Cover, IconButton, KindBadge } from '@/ui/primitives'

export function SongRow({
  song,
  index,
  onMenu,
  inAlbum = false,
  showAlbum = false,
}: {
  song: Suggestion
  index: number
  onMenu: (target: RemoteTarget) => void
  /** Page d'album : pas de pochette (la même partout). */
  inAlbum?: boolean
  /** Page d'un artiste : l'artiste est déjà connu, on montre l'album à la place. Partout
   * ailleurs (mix, découvertes), l'artiste : l'album seul ne dit pas qui chante. */
  showAlbum?: boolean
}) {
  const detail = showAlbum ? song.album : song.artists.join(', ') || song.album
  const pending = useRemote((s) => s.pending[song.youtube_id])
  const target: RemoteTarget = { song, trackId: song.track?.id ?? null }
  return (
    <li className="group flex items-center gap-1 rounded-2xl transition-colors hover:bg-white/5">
      <button
        type="button"
        onClick={() => {
          remote(target, { kind: 'play' })
        }}
        aria-label={t(`Lire ${song.title}`, `Play ${song.title}`)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-2 text-left"
      >
        <span className="w-6 shrink-0 text-center font-mono text-sm text-[var(--color-fg-muted)] tabular-nums">
          {index}
        </span>
        {!inAlbum && <Cover src={song.track?.cover_small_url ?? song.thumbnail} className="size-12" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{song.title}</span>
          <span className="flex items-center gap-1.5 truncate text-sm text-[var(--color-fg-muted)]">
            {song.kind !== 'official' && <KindBadge kind={song.kind} />}
            <span className="truncate">
              {[detail, formatDuration(song.duration_s)].filter(Boolean).join(' · ')}
            </span>
          </span>
        </span>
        {pending ? (
          <span className="flex items-center gap-1 font-mono text-xs text-[var(--color-pink-300)] tabular-nums">
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
            {Math.round(pending.progress * 100)}%
          </span>
        ) : song.track ? (
          <span className="grid size-8 place-items-center text-emerald-300" aria-label={t('Prêt', 'Ready')}>
            <Check className="size-4" />
          </span>
        ) : null}
      </button>
      <IconButton
        label={t(`Actions pour ${song.title}`, `Actions for ${song.title}`)}
        onClick={() => {
          onMenu(target)
        }}
      >
        <MoreHorizontal className="size-5" />
      </IconButton>
    </li>
  )
}
