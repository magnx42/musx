import {
  Heart,
  ImageUp,
  ListEnd,
  ListPlus,
  ListStart,
  ListX,
  Pencil,
  Radio,
  Plus,
  Trash2,
} from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'

import { formatDuration } from '@/lib/format'
import {
  useAddToPlaylist,
  useCreatePlaylist,
  useDeleteTrack,
  usePlaylists,
  useReplaceCover,
  useSetFavorite,
  useUpdateTrack,
} from '@/lib/queries'
import { t } from '@/lib/i18n'
import type { Track, TrackPatch } from '@/lib/types'
import { player } from '@/audio/controller'
import { usePlayer } from '@/stores/player'
import { toast } from '@/stores/toasts'
import { Cover, Dialog, GhostButton, Mosaic, PrimaryButton, inputClass } from '@/ui/primitives'

type Mode = 'menu' | 'playlist' | 'edit' | 'delete'

/** Actions d'un morceau dans une feuille (mobile) / fenêtre (desktop). */
export function TrackActions({
  track: requested,
  onClose,
  onRemoveFromPlaylist,
}: {
  track: Track | null
  onClose: () => void
  /** Fourni dans une playlist modifiable : ajoute « Retirer de la playlist » au menu. */
  onRemoveFromPlaylist?: (() => void) | undefined
}) {
  // Dernier morceau ouvert, gardé pendant la sortie animée (sinon la feuille redescend vide).
  const [shown, setShown] = useState(requested)
  if (requested && requested !== shown) setShown(requested)
  const track = requested ?? shown
  // Le mode est lié au morceau ouvert : un autre morceau rouvre toujours sur le menu.
  const [state, setState] = useState<{ trackId: number | null; mode: Mode }>({ trackId: null, mode: 'menu' })
  // Chaque ouverture repart de la liste complète des actions (et pas du dernier sous-écran,
  // ex. « Ajouter à une playlist » abandonné).
  const [lastRequested, setLastRequested] = useState(requested)
  if (requested !== lastRequested) {
    setLastRequested(requested)
    if (requested) setState({ trackId: requested.id, mode: 'menu' })
  }
  const mode: Mode = state.trackId === track?.id ? state.mode : 'menu'
  const setMode = (next: Mode) => {
    setState({ trackId: track?.id ?? null, mode: next })
  }

  const title =
    mode === 'playlist'
      ? t('Ajouter à une playlist', 'Add to playlist')
      : mode === 'edit'
        ? t('Modifier les informations', 'Edit details')
        : mode === 'delete'
          ? t('Supprimer ce morceau ?', 'Delete this track?')
          : (track?.title ?? '')

  return (
    <Dialog open={requested !== null} onClose={onClose} title={title}>
      {track && mode === 'menu' && (
        <Menu track={track} onPick={setMode} onDone={onClose} onRemoveFromPlaylist={onRemoveFromPlaylist} />
      )}
      {track && mode === 'playlist' && <PlaylistPicker track={track} onDone={onClose} />}
      {track && mode === 'edit' && <EditForm track={track} onDone={onClose} />}
      {track && mode === 'delete' && <DeleteConfirm track={track} onDone={onClose} />}
    </Dialog>
  )
}

function ActionButton({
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
      className={`flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left transition-colors hover:bg-white/8 ${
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
  track,
  onPick,
  onDone,
  onRemoveFromPlaylist,
}: {
  track: Track
  onPick: (mode: Mode) => void
  onDone: () => void
  onRemoveFromPlaylist?: (() => void) | undefined
}) {
  const cover = useReplaceCover()
  const favorite = useSetFavorite()
  const fileInput = useRef<HTMLInputElement>(null)
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Cover src={track.cover_url} className="size-16" />
        <div className="min-w-0 text-sm text-[var(--color-fg-muted)]">
          <p className="truncate text-[var(--color-fg)]">{track.artist}</p>
          <p className="truncate">{track.album ?? 'Single'}</p>
          <p className="font-mono text-xs tabular-nums">
            {formatDuration(track.duration_s)} · {track.codec.toUpperCase()}
            {track.bitrate_kbps ? ` ${track.bitrate_kbps} kb/s` : ''}
            {track.transcoded ? t(' (converti)', ' (converted)') : ''}
          </p>
        </div>
      </div>
      <div className="stagger space-y-1">
        <ActionButton
          icon={<Radio className="size-5" />}
          onClick={() => {
            void player.startRadioFrom(track)
            onDone()
          }}
        >
          {t('Lancer la radio', 'Start radio')}
        </ActionButton>
        <ActionButton
          icon={<ListStart className="size-5" />}
          onClick={() => {
            queueTrack(track, 'next')
            onDone()
          }}
        >
          {t('Lire ensuite', 'Play next')}
        </ActionButton>
        <ActionButton
          icon={<ListEnd className="size-5" />}
          onClick={() => {
            queueTrack(track, 'end')
            onDone()
          }}
        >
          {t('Ajouter à la file', 'Add to queue')}
        </ActionButton>
        <ActionButton
          icon={<ListPlus className="size-5" />}
          onClick={() => {
            onPick('playlist')
          }}
        >
          {t('Ajouter à une playlist', 'Add to playlist')}
        </ActionButton>
        <ActionButton
          icon={
            <Heart
              className={`size-5 ${track.favorite ? 'fill-current text-[var(--color-pink-300)]' : ''}`}
            />
          }
          onClick={() => {
            favorite.mutate(
              { id: track.id, favorite: !track.favorite },
              {
                onError: (e) => {
                  toast.error(e.message)
                },
              },
            )
            onDone()
          }}
        >
          {track.favorite
            ? t('Retirer des favoris', 'Remove from favorites')
            : t('Ajouter aux favoris', 'Add to favorites')}
        </ActionButton>
        {onRemoveFromPlaylist && (
          <ActionButton
            icon={<ListX className="size-5" />}
            onClick={() => {
              onRemoveFromPlaylist()
              onDone()
            }}
          >
            {t('Retirer de la playlist', 'Remove from playlist')}
          </ActionButton>
        )}
        <ActionButton
          icon={<Pencil className="size-5" />}
          onClick={() => {
            onPick('edit')
          }}
        >
          {t('Modifier les informations', 'Edit details')}
        </ActionButton>
        <ActionButton icon={<ImageUp className="size-5" />} onClick={() => fileInput.current?.click()}>
          {cover.isPending
            ? t('Envoi de la pochette…', 'Uploading cover…')
            : t('Remplacer la pochette', 'Replace cover')}
        </ActionButton>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            cover.mutate(
              { id: track.id, file },
              {
                onSuccess: () => {
                  toast.success(t('Pochette remplacée', 'Cover replaced'))
                },
                onError: (err) => {
                  toast.error(err.message)
                },
              },
            )
          }}
        />
        <ActionButton
          danger
          icon={<Trash2 className="size-5" />}
          onClick={() => {
            onPick('delete')
          }}
        >
          {t('Supprimer de la bibliothèque', 'Delete from library')}
        </ActionButton>
      </div>
    </div>
  )
}

function PlaylistPicker({ track, onDone }: { track: Track; onDone: () => void }) {
  const playlists = usePlaylists()
  const add = useAddToPlaylist()
  const create = useCreatePlaylist()
  const [name, setName] = useState('')

  function addTo(playlistId: number, playlistName: string) {
    add.mutate(
      { playlistId, trackIds: [track.id] },
      {
        onSuccess: () => {
          toast.success(t(`Ajouté à « ${playlistName} »`, `Added to “${playlistName}”`))
          onDone()
        },
        onError: (e) => {
          toast.error(e.message)
        },
      },
    )
  }

  return (
    <div className="space-y-4">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          const trimmed = name.trim()
          if (!trimmed) return
          create.mutate(trimmed, {
            onSuccess: (created) => {
              addTo(created.id, created.name)
            },
            onError: (err) => {
              toast.error(err.message)
            },
          })
        }}
      >
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value)
          }}
          placeholder={t('Nouvelle playlist', 'New playlist')}
          aria-label={t('Nom de la nouvelle playlist', 'New playlist name')}
          className={inputClass}
        />
        <PrimaryButton type="submit" disabled={!name.trim() || create.isPending} className="shrink-0 px-4">
          <Plus aria-hidden="true" className="size-4" />
          {t('Créer', 'Create')}
        </PrimaryButton>
      </form>
      <ul className="max-h-72 space-y-1 overflow-y-auto">
        {playlists.data?.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              disabled={add.isPending}
              onClick={() => {
                addTo(p.id, p.name)
              }}
              className="flex min-h-14 w-full items-center gap-3 rounded-2xl p-2 text-left hover:bg-white/8"
            >
              <Mosaic urls={p.cover_urls} image={p.image_small_url} className="size-11" />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="text-sm text-[var(--color-fg-muted)] tabular-nums">{p.track_count}</span>
            </button>
          </li>
        ))}
        {playlists.data?.length === 0 && (
          <li className="p-2 text-sm text-[var(--color-fg-muted)]">
            {t('Aucune playlist pour l’instant.', 'No playlists yet.')}
          </li>
        )}
      </ul>
    </div>
  )
}

function EditForm({ track, onDone }: { track: Track; onDone: () => void }) {
  const update = useUpdateTrack()
  const [form, setForm] = useState({
    title: track.title,
    artist: track.artist,
    album: track.album ?? '',
    album_artist: track.album_artist ?? '',
    year: track.year ? String(track.year) : '',
    track_number: track.track_number ? String(track.track_number) : '',
  })

  function field(
    key: keyof typeof form,
    label: string,
    opts: { required?: boolean; numeric?: boolean } = {},
  ) {
    return (
      <label className="block">
        <span className="mb-1 block text-sm text-[var(--color-fg-muted)]">{label}</span>
        <input
          required={opts.required}
          inputMode={opts.numeric ? 'numeric' : undefined}
          pattern={opts.numeric ? '[0-9]*' : undefined}
          value={form[key]}
          onChange={(e) => {
            setForm({ ...form, [key]: e.target.value })
          }}
          className={inputClass}
        />
      </label>
    )
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        const patch: TrackPatch = {
          title: form.title.trim(),
          artist: form.artist.trim(),
          album: form.album.trim() || null,
          album_artist: form.album_artist.trim() || null,
          year: form.year ? Number(form.year) : null,
          track_number: form.track_number ? Number(form.track_number) : null,
        }
        update.mutate(
          { id: track.id, patch },
          {
            onSuccess: () => {
              toast.success(t('Informations mises à jour', 'Details updated'))
              onDone()
            },
            onError: (err) => {
              toast.error(err.message)
            },
          },
        )
      }}
    >
      {field('title', t('Titre', 'Title'), { required: true })}
      {field('artist', t('Artiste', 'Artist'), { required: true })}
      {field('album', 'Album')}
      {field('album_artist', t('Artiste de l’album', 'Album artist'))}
      <div className="grid grid-cols-2 gap-3">
        {field('year', t('Année', 'Year'), { numeric: true })}
        {field('track_number', t('N° de piste', 'Track no.'), { numeric: true })}
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <GhostButton onClick={onDone}>{t('Annuler', 'Cancel')}</GhostButton>
        <PrimaryButton type="submit" disabled={update.isPending}>
          {t('Enregistrer', 'Save')}
        </PrimaryButton>
      </div>
    </form>
  )
}

function DeleteConfirm({ track, onDone }: { track: Track; onDone: () => void }) {
  const remove = useDeleteTrack()
  return (
    <div className="space-y-5">
      <p className="text-sm text-[var(--color-fg-muted)]">
        {t(
          `« ${track.title} » sera retiré de la bibliothèque et de toutes les playlists, et le fichier sera supprimé. Tu pourras le retélécharger.`,
          `“${track.title}” will be removed from the library and from every playlist, and the file will be deleted. You can download it again.`,
        )}
      </p>
      <div className="flex justify-end gap-2">
        <GhostButton onClick={onDone}>{t('Annuler', 'Cancel')}</GhostButton>
        <button
          type="button"
          disabled={remove.isPending}
          onClick={() => {
            remove.mutate(track.id, {
              onSuccess: () => {
                toast.success(t('Morceau supprimé', 'Track deleted'))
                onDone()
              },
              onError: (e) => {
                toast.error(e.message)
              },
            })
          }}
          className="inline-flex h-11 items-center rounded-[var(--radius-pill)] bg-[var(--color-danger)] px-5 text-sm font-medium text-black transition-[filter] hover:brightness-110 disabled:opacity-50"
        >
          {t('Supprimer', 'Delete')}
        </button>
      </div>
    </div>
  )
}

/** « Lire ensuite » / « Ajouter à la file » ; si rien ne joue, lance directement le morceau. */
function queueTrack(track: Track, where: 'next' | 'end') {
  const state = usePlayer.getState()
  if (state.queue.length === 0 || state.index < 0) {
    void player.playTracks([track], 0)
    return
  }
  if (where === 'next') state.insertNext([track])
  else state.append([track])
  toast.success(
    where === 'next'
      ? t(`« ${track.title} » jouera ensuite`, `“${track.title}” will play next`)
      : t(`« ${track.title} » ajouté à la file`, `“${track.title}” added to queue`),
  )
}
