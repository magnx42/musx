import { Heart, Pause, Pin, Play, Plus } from 'lucide-react'
import { useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router'

import { player } from '@/audio/controller'
import { api } from '@/lib/api'
import { plural } from '@/lib/format'
import { useCreatePlaylist, usePlaylists, useTracks } from '@/lib/queries'
import type { PlaylistDetail, TrackPage } from '@/lib/types'
import { toast } from '@/stores/toasts'
import { Dialog, inputClass, PrimaryButton } from '@/ui/primitives'
import { Logo, Wordmark } from '@/ui/Logo'

import { PlaylistActions, type PlaylistTarget } from '@/features/playlists/PlaylistActions'
import { useSourceState } from '@/features/player/usePlayState'
import { useLongPress } from '@/ui/useLongPress'

import { AccountMenu } from './AccountMenu'
import { isNavActive, MAIN_NAV } from './nav'
import { t } from '@/lib/i18n'

/** Lance une playlist (ou les favoris) sans ouvrir sa page ; si c'est elle qui joue : pause. */
function playPlaylist(id: number | 'favorites') {
  const context = id === 'favorites' ? 'favorites' : `playlist:${String(id)}`
  player
    .playOrToggle(context, async () =>
      id === 'favorites'
        ? (await api.get<TrackPage>('/api/tracks?view=favorites&limit=500')).items
        : (await api.get<PlaylistDetail>(`/api/playlists/${String(id)}`)).items.map((i) => i.track),
    )
    .catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : t('Lecture impossible', 'Can’t play'))
    })
}

/**
 * Barre latérale (PC) — contenu inspiré de YouTube Music : trois entrées, puis les playlists
 * elles-mêmes, Favoris (automatique) en tête ; le reste dans le menu de compte.
 */
export function Sidebar() {
  const location = useLocation()
  const playlists = usePlaylists()
  const favorites = useTracks({ view: 'favorites', limit: 1 })
  const favoriteCount = favorites.data?.total ?? 0
  const [creating, setCreating] = useState(false)
  const [menu, setMenu] = useState<PlaylistTarget | null>(null)

  return (
    <aside className="glass sticky top-4 hidden h-[calc(100dvh-var(--space-player-desktop)-1.5rem)] flex-col overflow-hidden rounded-[var(--radius-card)] md:flex">
      <div className="flex items-center gap-2.5 px-5 pt-5 pb-4">
        <Logo className="size-9" />
        <Wordmark className="text-[1.75rem]" />
      </div>

      <nav aria-label={t('Navigation principale', 'Main navigation')} className="flex flex-col gap-0.5 px-3">
        {MAIN_NAV.map((item) => {
          const Icon = item.icon
          const active = isNavActive(item, location.pathname)
          return (
            <NavLink
              key={item.to}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              className={`press relative flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] transition-colors ${
                active
                  ? 'bg-gradient-to-r from-[var(--color-magenta-500)]/22 to-white/6 font-medium text-[var(--color-fg)] shadow-[inset_0_0_0_1px_oklch(1_0_0/0.08)]'
                  : 'text-[var(--color-fg-muted)] hover:bg-white/5'
              }`}
            >
              <Icon className={`size-5 ${active ? 'text-[var(--color-pink-300)]' : ''}`} />
              {item.label}
            </NavLink>
          )
        })}
      </nav>

      <div className="mx-5 my-4 h-px bg-white/8" />

      <div className="px-3">
        <button
          type="button"
          onClick={() => {
            setCreating(true)
          }}
          className="press flex h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-pill)] bg-white/8 text-sm font-medium hover:bg-white/12"
        >
          <Plus aria-hidden="true" className="size-4" />
          {t('Nouvelle playlist', 'New playlist')}
        </button>
      </div>

      <ul
        aria-label="Playlists"
        className="mt-3 min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 pb-3 [scrollbar-width:thin]"
      >
        {favoriteCount > 0 && (
          <SidebarPlaylist
            to="/playlists/favoris"
            name={t('Favoris', 'Favorites')}
            subtitle={t('Playlist automatique', 'Automatic playlist')}
            pinned
            context="favorites"
            onPlay={() => {
              playPlaylist('favorites')
            }}
            onMenu={() => {
              setMenu({ kind: 'favorites' })
            }}
          />
        )}
        {playlists.data?.map((p) => (
          <SidebarPlaylist
            key={p.id}
            to={`/playlists/${String(p.id)}`}
            name={p.name}
            subtitle={
              p.is_owner
                ? `${p.shared ? t('Partagée · ', 'Shared · ') : ''}${plural(p.track_count, t('morceau', 'track'), t('morceaux', 'tracks'))}`
                : t(`Partagée par ${p.owner.username}`, `Shared by ${p.owner.username}`)
            }
            context={`playlist:${String(p.id)}`}
            onPlay={() => {
              playPlaylist(p.id)
            }}
            onMenu={() => {
              setMenu({ kind: 'playlist', id: p.id, name: p.name, isOwner: p.is_owner })
            }}
          />
        ))}
      </ul>

      <div className="shrink-0 border-t border-white/8 p-3">
        <AccountMenu placement="up" />
      </div>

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
    </aside>
  )
}

function SidebarPlaylist({
  to,
  name,
  subtitle,
  pinned = false,
  context,
  onPlay,
  onMenu,
}: {
  to: string
  name: string
  subtitle: string
  pinned?: boolean
  context: string
  onPlay: () => void
  onMenu: () => void
}) {
  const longPress = useLongPress(onMenu)
  const { playing } = useSourceState(context)
  return (
    <li className="group relative">
      <NavLink
        to={to}
        {...longPress}
        className={({ isActive }) =>
          `press flex min-h-14 flex-col justify-center rounded-2xl py-2 pr-12 pl-3 ${
            isActive ? 'bg-white/10' : 'hover:bg-white/6'
          }`
        }
      >
        <span className="flex items-center gap-1.5 truncate text-[15px] font-medium">
          {pinned && (
            <Heart
              aria-hidden="true"
              className="size-3.5 shrink-0 fill-[var(--color-pink-300)] text-[var(--color-pink-300)]"
            />
          )}
          <span className="truncate">{name}</span>
        </span>
        <span className="flex items-center gap-1 truncate text-xs text-[var(--color-fg-muted)]">
          {pinned && <Pin aria-hidden="true" className="size-3 shrink-0" />}
          {subtitle}
        </span>
      </NavLink>
      <button
        type="button"
        onClick={onPlay}
        aria-label={
          playing ? t(`Mettre en pause ${name}`, `Pause ${name}`) : t(`Lire ${name}`, `Play ${name}`)
        }
        className={`press absolute top-1/2 right-2 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-[var(--color-fg)] text-[var(--color-night-950)] shadow-lg transition-opacity group-hover:opacity-100 focus-visible:opacity-100 ${
          playing ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {playing ? (
          <Pause className="size-4 fill-current" />
        ) : (
          <Play className="size-4 translate-x-px fill-current" />
        )}
      </button>
    </li>
  )
}

export function CreatePlaylistDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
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
              void navigate(`/playlists/${String(p.id)}`)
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
