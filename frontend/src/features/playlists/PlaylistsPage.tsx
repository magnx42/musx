import { Plus, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { formatLongDuration, plural } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useCreatePlaylist, usePlaylists } from '@/lib/queries'
import type { PlaylistSummary } from '@/lib/types'
import { useLongPress } from '@/ui/useLongPress'

import { AutoPlaylistsGrid } from '@/features/mixes/Mixes'

import { PlaylistActions, type PlaylistTarget } from './PlaylistActions'
import { toast } from '@/stores/toasts'
import { Dialog, EmptyState, IconButton, Mosaic, PrimaryButton, Skeleton, inputClass } from '@/ui/primitives'

export function PlaylistsGrid() {
  const playlists = usePlaylists()
  const [creating, setCreating] = useState(false)
  const [menu, setMenu] = useState<PlaylistTarget | null>(null)

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <PrimaryButton
          onClick={() => {
            setCreating(true)
          }}
        >
          <Plus aria-hidden="true" className="size-4" />
          {t('Nouvelle playlist', 'New playlist')}
        </PrimaryButton>
      </div>
      {playlists.isPending && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="aspect-square w-full" />
          ))}
        </div>
      )}
      {playlists.data?.length === 0 && (
        <EmptyState
          title={t('Aucune playlist', 'No playlists')}
          body={t(
            'Crée ta première playlist, ou importe-en une depuis YouTube.',
            'Create your first playlist, or import one from YouTube.',
          )}
        />
      )}
      {playlists.data && playlists.data.length > 0 && (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {playlists.data.map((p, i) => (
            <PlaylistCard
              key={p.id}
              playlist={p}
              order={i}
              onMenu={() => {
                setMenu({ kind: 'playlist', id: p.id, name: p.name, isOwner: p.is_owner })
              }}
            />
          ))}
        </ul>
      )}
      <AutoPlaylistsGrid />
      <CreatePlaylistDialog
        open={creating}
        onClose={() => {
          setCreating(false)
        }}
      />
      <PlaylistActions
        target={menu}
        onClose={() => {
          setMenu(null)
        }}
      />
    </div>
  )
}

/** Écoutée le plus récemment d'abord ; jamais lancée : la plus récemment modifiée. */
function byRecentPlay(a: PlaylistSummary, b: PlaylistSummary): number {
  const played = (p: PlaylistSummary) => (p.last_played_at ? Date.parse(p.last_played_at) : 0)
  return played(b) - played(a) || Date.parse(b.updated_at) - Date.parse(a.updated_at)
}

/** Bibliothèque : les playlists écoutées récemment, en rangée qu'on fait défiler à l'horizontale. */
export function PlaylistsRow() {
  const playlists = usePlaylists()
  const [creating, setCreating] = useState(false)
  const [menu, setMenu] = useState<PlaylistTarget | null>(null)
  const sorted = useMemo(() => [...(playlists.data ?? [])].sort(byRecentPlay), [playlists.data])

  return (
    <section aria-labelledby="library-playlists" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="library-playlists" className="text-xl font-semibold tracking-tight">
          Playlists
        </h2>
        <div className="flex items-center gap-1">
          <IconButton
            label={t('Nouvelle playlist', 'New playlist')}
            onClick={() => {
              setCreating(true)
            }}
          >
            <Plus className="size-5" />
          </IconButton>
          <Link
            to="/library/playlists"
            className="flex h-11 items-center rounded-full px-3 text-sm text-[var(--color-fg-muted)] hover:bg-white/8 hover:text-[var(--color-fg)]"
          >
            {t('Tout voir', 'See all')}
          </Link>
        </div>
      </div>
      {playlists.isPending && (
        <div className="flex gap-4 overflow-hidden" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="aspect-square w-32 shrink-0 md:w-44" />
          ))}
        </div>
      )}
      {playlists.data?.length === 0 && (
        <p className="text-sm text-[var(--color-fg-muted)]">
          {t(
            'Aucune playlist : crée-en une avec « + », ou importe-la depuis YouTube.',
            'No playlists yet: create one with “+”, or import one from YouTube.',
          )}
        </p>
      )}
      {sorted.length > 0 && (
        <ul className="-mx-3 flex snap-x scroll-px-3 gap-4 overflow-x-auto px-3 pb-2 [scrollbar-width:none] md:-mx-4 md:scroll-px-4 md:px-4 [&::-webkit-scrollbar]:hidden">
          {sorted.map((p, i) => (
            <PlaylistCard
              key={p.id}
              playlist={p}
              order={i}
              className="w-32 shrink-0 snap-start md:w-44"
              onMenu={() => {
                setMenu({ kind: 'playlist', id: p.id, name: p.name, isOwner: p.is_owner })
              }}
            />
          ))}
        </ul>
      )}
      <CreatePlaylistDialog
        open={creating}
        onClose={() => {
          setCreating(false)
        }}
      />
      <PlaylistActions
        target={menu}
        onClose={() => {
          setMenu(null)
        }}
      />
    </section>
  )
}

function PlaylistCard({
  playlist: p,
  order,
  onMenu,
  className = '',
}: {
  playlist: PlaylistSummary
  order: number
  onMenu: () => void
  className?: string
}) {
  const longPress = useLongPress(onMenu)
  return (
    <li className={`rise-in ${className}`} style={{ ['--i' as string]: order }}>
      <Link to={`/playlists/${String(p.id)}`} {...longPress} className="press focus-card group block">
        <Mosaic
          urls={p.cover_urls}
          image={p.image_url}
          className="focus-target aspect-square w-full shadow-xl shadow-black/40 transition-transform duration-300 group-hover:-translate-y-1"
        />
        <p className="mt-2 flex items-center gap-1.5 font-medium">
          <span className="truncate">{p.name}</span>
          {p.shared && (
            <Users
              aria-label={t('Playlist partagée', 'Shared playlist')}
              className="size-4 shrink-0 text-[var(--color-pink-300)]"
            />
          )}
        </p>
        <p className="truncate text-sm text-[var(--color-fg-muted)]">
          {p.is_owner ? '' : t(`par ${p.owner.username} · `, `by ${p.owner.username} · `)}
          {plural(p.track_count, t('morceau', 'track'), t('morceaux', 'tracks'))}
          {p.track_count ? ` · ${formatLongDuration(p.duration_s)}` : ''}
        </p>
      </Link>
    </li>
  )
}

function CreatePlaylistDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreatePlaylist()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  return (
    <Dialog open={open} onClose={onClose} title={t('Nouvelle playlist', 'New playlist')}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          create.mutate(name.trim(), {
            onSuccess: (p) => {
              setName('')
              onClose()
              void navigate(`/playlists/${p.id}`)
            },
            onError: (err) => {
              toast.error(err.message)
            },
          })
        }}
      >
        <input
          required
          autoFocus
          aria-label={t('Nom de la playlist', 'Playlist name')}
          placeholder={t('Nom de la playlist', 'Playlist name')}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
          }}
          className={inputClass}
        />
        <div className="flex justify-end">
          <PrimaryButton type="submit" disabled={!name.trim() || create.isPending}>
            {t('Créer', 'Create')}
          </PrimaryButton>
        </div>
      </form>
    </Dialog>
  )
}
