import { ListEnd, ListStart, Pencil, Play, Shuffle, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { player } from '@/audio/controller'
import { shuffled } from '@/audio/queue'
import { api } from '@/lib/api'
import { t } from '@/lib/i18n'
import { useDeletePlaylist, useUpdatePlaylist } from '@/lib/queries'
import type { PlaylistDetail, Track, TrackPage } from '@/lib/types'
import { usePlayer } from '@/stores/player'
import { toast } from '@/stores/toasts'
import { Dialog, GhostButton, PrimaryButton, inputClass } from '@/ui/primitives'

/** Cible du menu : une playlist, ou les Favoris (playlist automatique : ni renommage ni suppression). */
export type PlaylistTarget =
  { kind: 'playlist'; id: number; name: string; isOwner: boolean } | { kind: 'favorites' }

type Mode = 'menu' | 'rename' | 'delete'

async function loadTracks(target: PlaylistTarget): Promise<Track[]> {
  if (target.kind === 'favorites') {
    return (await api.get<TrackPage>('/api/tracks?view=favorites&limit=500')).items
  }
  return (await api.get<PlaylistDetail>(`/api/playlists/${String(target.id)}`)).items.map((i) => i.track)
}

/**
 * Menu d'une playlist (appui long, clic droit) : lecture, file, renommer, supprimer.
 * Les morceaux ne sont chargés qu'au moment d'une action de lecture.
 */
export function PlaylistActions({
  target: requested,
  onClose,
}: {
  target: PlaylistTarget | null
  onClose: () => void
}) {
  // Dernière cible ouverte, gardée pendant la sortie animée.
  const [shown, setShown] = useState(requested)
  if (requested && requested !== shown) setShown(requested)
  const target = requested ?? shown
  const [state, setState] = useState<{ key: string | null; mode: Mode }>({ key: null, mode: 'menu' })
  // Chaque ouverture repart de la liste complète (pas de « Renommer » abandonné).
  const [lastRequested, setLastRequested] = useState(requested)
  if (requested !== lastRequested) {
    setLastRequested(requested)
    if (requested) {
      setState({ key: requested.kind === 'favorites' ? 'favorites' : String(requested.id), mode: 'menu' })
    }
  }
  const key = target ? (target.kind === 'favorites' ? 'favorites' : String(target.id)) : null
  const mode: Mode = state.key === key ? state.mode : 'menu'
  const setMode = (next: Mode) => {
    setState({ key, mode: next })
  }
  const name = target?.kind === 'playlist' ? target.name : t('Favoris', 'Favorites')
  const title =
    mode === 'rename'
      ? t('Renommer la playlist', 'Rename playlist')
      : mode === 'delete'
        ? t('Supprimer la playlist ?', 'Delete playlist?')
        : name

  return (
    <Dialog open={requested !== null} onClose={onClose} title={title}>
      {target && mode === 'menu' && <Menu target={target} onPick={setMode} onDone={onClose} />}
      {target?.kind === 'playlist' && mode === 'rename' && (
        <RenameForm id={target.id} current={target.name} onDone={onClose} />
      )}
      {target?.kind === 'playlist' && mode === 'delete' && (
        <DeleteConfirm id={target.id} name={target.name} onDone={onClose} />
      )}
    </Dialog>
  )
}

function Action({
  icon,
  children,
  onClick,
  danger = false,
}: {
  icon: ReactNode
  children: ReactNode
  onClick: () => void
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`press flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left transition-colors hover:bg-white/8 ${
        danger ? 'text-[var(--color-danger)]' : ''
      }`}
    >
      <span aria-hidden="true" className="grid size-9 place-items-center rounded-xl bg-white/5">
        {icon}
      </span>
      {children}
    </button>
  )
}

function Menu({
  target,
  onPick,
  onDone,
}: {
  target: PlaylistTarget
  onPick: (mode: Mode) => void
  onDone: () => void
}) {
  const run = (action: (tracks: Track[]) => void) => {
    onDone()
    loadTracks(target)
      .then((tracks) => {
        if (tracks.length === 0) {
          toast.info(t('Playlist vide', 'Empty playlist'))
          return
        }
        action(tracks)
      })
      .catch((e: unknown) => {
        toast.error(e instanceof Error ? e.message : t('Lecture impossible', 'Playback failed'))
      })
  }
  const enqueue = (tracks: Track[], where: 'next' | 'end') => {
    const state = usePlayer.getState()
    if (state.queue.length === 0 || state.index < 0) {
      void player.playTracks(tracks, 0)
      return
    }
    if (where === 'next') state.insertNext(tracks)
    else state.append(tracks)
    toast.success(
      where === 'next' ? t('Jouera ensuite', 'Will play next') : t('Ajoutée à la file', 'Added to queue'),
    )
  }

  return (
    <div className="stagger space-y-1">
      <Action
        icon={<Play className="size-5" />}
        onClick={() => {
          run((tracks) => void player.playTracks(tracks, 0))
        }}
      >
        {t('Lire', 'Play')}
      </Action>
      <Action
        icon={<Shuffle className="size-5" />}
        onClick={() => {
          run((tracks) => void player.playTracks(shuffled(tracks), 0))
        }}
      >
        {t('Lecture aléatoire', 'Shuffle')}
      </Action>
      <Action
        icon={<ListStart className="size-5" />}
        onClick={() => {
          run((tracks) => {
            enqueue(tracks, 'next')
          })
        }}
      >
        {t('Lire ensuite', 'Play next')}
      </Action>
      <Action
        icon={<ListEnd className="size-5" />}
        onClick={() => {
          run((tracks) => {
            enqueue(tracks, 'end')
          })
        }}
      >
        {t('Ajouter à la file', 'Add to queue')}
      </Action>
      {/* Renommer, supprimer : créateur seulement (un invité ajoute et réordonne). */}
      {target.kind === 'playlist' && target.isOwner && (
        <>
          <Action
            icon={<Pencil className="size-5" />}
            onClick={() => {
              onPick('rename')
            }}
          >
            {t('Renommer', 'Rename')}
          </Action>
          <Action
            danger
            icon={<Trash2 className="size-5" />}
            onClick={() => {
              onPick('delete')
            }}
          >
            {t('Supprimer la playlist', 'Delete playlist')}
          </Action>
        </>
      )}
    </div>
  )
}

export function RenameForm({ id, current, onDone }: { id: number; current: string; onDone: () => void }) {
  const update = useUpdatePlaylist()
  const [name, setName] = useState(current)
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        update.mutate(
          { id, name: name.trim() },
          {
            onSuccess: onDone,
            onError: (err) => {
              toast.error(err.message)
            },
          },
        )
      }}
    >
      <input
        required
        autoFocus
        aria-label={t('Nom de la playlist', 'Playlist name')}
        value={name}
        onChange={(e) => {
          setName(e.target.value)
        }}
        className={inputClass}
      />
      <div className="flex justify-end gap-2">
        <GhostButton onClick={onDone}>{t('Annuler', 'Cancel')}</GhostButton>
        <PrimaryButton type="submit" disabled={!name.trim() || update.isPending}>
          {t('Renommer', 'Rename')}
        </PrimaryButton>
      </div>
    </form>
  )
}

export function DeleteConfirm({ id, name, onDone }: { id: number; name: string; onDone: () => void }) {
  const remove = useDeletePlaylist()
  const navigate = useNavigate()
  const location = useLocation()
  return (
    <>
      <p className="text-sm text-[var(--color-fg-muted)]">
        {t(
          `« ${name} » sera supprimée. Les morceaux restent dans ta bibliothèque.`,
          `“${name}” will be deleted. The tracks stay in your library.`,
        )}
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <GhostButton onClick={onDone}>{t('Annuler', 'Cancel')}</GhostButton>
        <button
          type="button"
          disabled={remove.isPending}
          onClick={() => {
            remove.mutate(id, {
              onSuccess: () => {
                onDone()
                // On était sur la page de cette playlist : elle n'existe plus.
                if (location.pathname === `/playlists/${String(id)}`) void navigate('/library/playlists')
              },
              onError: (e) => {
                toast.error(e.message)
              },
            })
          }}
          className="inline-flex h-11 items-center rounded-[var(--radius-pill)] bg-[var(--color-danger)] px-5 text-sm font-medium text-black hover:brightness-110 disabled:opacity-50"
        >
          {t('Supprimer', 'Delete')}
        </button>
      </div>
    </>
  )
}
