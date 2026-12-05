import { Plus, Users } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { formatLongDuration, plural } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useCreatePlaylist, usePlaylists } from '@/lib/queries'
import type { PlaylistSummary } from '@/lib/types'
import { useLongPress } from '@/ui/useLongPress'

import { PlaylistActions, type PlaylistTarget } from './PlaylistActions'
import { toast } from '@/stores/toasts'
import { Dialog, EmptyState, Mosaic, PrimaryButton, Skeleton, inputClass } from '@/ui/primitives'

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

function PlaylistCard({
  playlist: p,
  order,
  onMenu,
}: {
  playlist: PlaylistSummary
  order: number
  onMenu: () => void
}) {
  const longPress = useLongPress(onMenu)
  return (
    <li className="rise-in" style={{ ['--i' as string]: order }}>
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
