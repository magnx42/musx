import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, ImageMinus, ImagePlus, Pencil, Shuffle, Trash2, Users, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'

import { player } from '@/audio/controller'
import { PlayAllButton } from '@/features/player/PlayAllButton'
import { shuffled } from '@/audio/queue'
import { TrackActions } from '@/features/library/TrackActions'
import { TrackListSkeleton, TrackRow } from '@/features/library/TrackList'
import { formatLongDuration, plural } from '@/lib/format'
import {
  useDeletePlaylist,
  useMovePlaylistItem,
  usePlaylist,
  usePlaylistImage,
  useRemovePlaylistItem,
  useUpdatePlaylist,
} from '@/lib/queries'
import { t } from '@/lib/i18n'
import type { Person, PlaylistItem, Track, Visibility } from '@/lib/types'
import { Avatar } from '@/ui/Avatar'
import { VISIBILITY_HINT, VISIBILITY_LABEL } from '@/lib/visibility'
import { VisibilityIcon } from '@/ui/VisibilityIcon'

import { OfflineToggle } from '@/features/offline/Offline'

import { SharePanel } from './SharePanel'
import { toast } from '@/stores/toasts'
import {
  Dialog,
  EmptyState,
  GhostButton,
  IconButton,
  Mosaic,
  PrimaryButton,
  inputClass,
} from '@/ui/primitives'

export function PlaylistPage() {
  const id = Number(useParams().id)
  const playlist = usePlaylist(id)
  const move = useMovePlaylistItem()
  const remove = useRemovePlaylistItem()
  const [menuTrack, setMenuTrack] = useState<Track | null>(null)
  // Entrée de playlist du menu ouvert, pour proposer « Retirer de la playlist ».
  const [menuItemId, setMenuItemId] = useState<number | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [sharing, setSharing] = useState(false)
  const image = usePlaylistImage()
  const fileInput = useRef<HTMLInputElement>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    // Appui long sur mobile pour ne pas confondre glisser et défiler.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  if (playlist.isPending) return <TrackListSkeleton />
  if (playlist.isError) {
    return (
      <EmptyState
        title={t('Playlist introuvable', 'Playlist not found')}
        body={t('Elle a peut-être été supprimée.', 'It may have been deleted.')}
      />
    )
  }
  const data = playlist.data
  // Qui a ajouté quoi (playlist partagée) : photo et pseudo des participants.
  const people = new Map<string, Person>(
    [data.owner, ...data.members].map((person) => [person.username, person]),
  )

  function removeItem(itemId: number) {
    remove.mutate(
      { playlistId: data.id, itemId },
      {
        onError: (e) => {
          toast.error(e.message)
        },
      },
    )
  }

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const toIndex = data.items.findIndex((i) => i.item_id === over.id)
    move.mutate(
      { playlistId: data.id, itemId: Number(active.id), toIndex },
      {
        onError: (e) => {
          toast.error(e.message)
        },
      },
    )
  }

  return (
    <section className="space-y-6">
      <header className="flex flex-col items-start gap-6 pt-2 sm:flex-row sm:items-end md:pt-6">
        <Mosaic
          urls={data.cover_urls}
          image={data.image_url}
          className="cover-in size-48 self-center shadow-2xl shadow-black/50 sm:self-auto md:size-56"
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-[0.2em] text-[var(--color-pink-300)] uppercase">
            Playlist
          </p>
          <h1 className="display mt-2 text-5xl break-words md:text-7xl">{data.name}</h1>
          {data.is_owner ? (
            <VisibilityPicker playlistId={data.id} value={data.visibility} />
          ) : (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-[var(--color-fg-muted)]">
              <VisibilityIcon value={data.visibility} />
              {VISIBILITY_LABEL[data.visibility]}
              {!data.can_edit && t(' · lecture seule', ' · read-only')}
            </p>
          )}
          <p className="mt-2 text-sm text-[var(--color-fg-muted)]">
            {!data.is_owner && (
              <>
                {t('Par', 'By')}{' '}
                <Link to={`/u/${data.owner.username}`} className="underline-offset-2 hover:underline">
                  {data.owner.username}
                </Link>{' '}
                ·{' '}
              </>
            )}
            {plural(data.track_count, t('morceau', 'track'), t('morceaux', 'tracks'))}
            {data.track_count ? ` · ${formatLongDuration(data.duration_s)}` : ''}
          </p>
          {data.items.length > 0 && (
            <div className="mt-5 flex flex-wrap gap-2">
              <PlayAllButton
                context={`playlist:${String(data.id)}`}
                tracks={data.items.map((i) => i.track)}
              />
              <GhostButton
                onClick={() =>
                  void player.playTracks(
                    shuffled(data.items.map((i) => i.track)),
                    0,
                    `playlist:${String(data.id)}`,
                  )
                }
              >
                <Shuffle aria-hidden="true" className="size-4" />
                {t('Aléatoire', 'Shuffle')}
              </GhostButton>
              <OfflineToggle playlistId={data.id} name={data.name} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => {
              setSharing(true)
            }}
            aria-label={
              data.is_owner ? t('Partager la playlist', 'Share playlist') : t('Participants', 'Members')
            }
            className="press flex h-11 items-center gap-1 rounded-[var(--radius-pill)] px-2 hover:bg-white/8"
          >
            {data.shared ? (
              <span className="flex -space-x-2">
                {[data.owner, ...data.members].slice(0, 4).map((person) => (
                  <Avatar
                    key={person.id}
                    person={person}
                    className="size-8 ring-2 ring-[var(--color-night-950)]"
                  />
                ))}
              </span>
            ) : (
              <Users aria-hidden="true" className="size-5" />
            )}
          </button>
          {data.is_owner && (
            <>
              <IconButton
                label={
                  data.image_url
                    ? t('Changer la photo', 'Change photo')
                    : t('Choisir une photo', 'Choose a photo')
                }
                onClick={() => fileInput.current?.click()}
              >
                <ImagePlus className="size-5" />
              </IconButton>
              {data.image_url && (
                <IconButton
                  label={t('Revenir à la mosaïque', 'Back to mosaic')}
                  onClick={() => {
                    image.mutate(
                      { id: data.id, file: null },
                      {
                        onError: (e) => {
                          toast.error(e.message)
                        },
                      },
                    )
                  }}
                >
                  <ImageMinus className="size-5" />
                </IconButton>
              )}
              <IconButton
                label={t('Renommer', 'Rename')}
                onClick={() => {
                  setRenaming(true)
                }}
              >
                <Pencil className="size-5" />
              </IconButton>
              <IconButton
                label={t('Supprimer la playlist', 'Delete playlist')}
                onClick={() => {
                  setDeleting(true)
                }}
              >
                <Trash2 className="size-5" />
              </IconButton>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                hidden
                aria-label={t('Photo de la playlist', 'Playlist photo')}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  image.mutate(
                    { id: data.id, file },
                    {
                      onError: (err) => {
                        toast.error(err.message)
                      },
                    },
                  )
                }}
              />
            </>
          )}
        </div>
      </header>

      {data.items.length > 0 && !data.can_edit ? (
        // Visiteur (playlist publique ou d'ami) : écoute seulement, pas de réorganisation.
        <ul className="space-y-0.5">
          {data.items.map((item, index) => (
            <li key={item.item_id}>
              <TrackRow
                track={item.track}
                index={index + 1}
                onMenu={() => {
                  setMenuTrack(item.track)
                }}
                onPlay={() =>
                  void player.playTracks(
                    data.items.map((i) => i.track),
                    index,
                    `playlist:${String(data.id)}`,
                  )
                }
              />
            </li>
          ))}
        </ul>
      ) : data.items.length === 0 ? (
        <EmptyState
          title={t('Playlist vide', 'Empty playlist')}
          body={t(
            'Ajoute des morceaux depuis ta bibliothèque avec le menu « … ».',
            'Add tracks from your library with the “…” menu.',
          )}
          action={
            <Link to="/library/tracks">
              <PrimaryButton>{t('Ouvrir la bibliothèque', 'Open library')}</PrimaryButton>
            </Link>
          }
        />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
          accessibility={{
            screenReaderInstructions: {
              draggable: t(
                'Pour déplacer un morceau, appuie sur Espace, utilise les flèches, puis Espace pour déposer ou Échap pour annuler.',
                'To move a track, press Space, use the arrow keys, then Space to drop or Escape to cancel.',
              ),
            },
          }}
        >
          <SortableContext items={data.items.map((i) => i.item_id)} strategy={verticalListSortingStrategy}>
            <ul className="space-y-0.5">
              {data.items.map((item, index) => (
                <SortableRow
                  key={item.item_id}
                  item={item}
                  adder={data.shared && item.added_by ? (people.get(item.added_by) ?? null) : null}
                  index={index + 1}
                  onPlay={() =>
                    void player.playTracks(
                      data.items.map((i) => i.track),
                      index,
                      `playlist:${String(data.id)}`,
                    )
                  }
                  onMenu={() => {
                    setMenuTrack(item.track)
                    setMenuItemId(item.item_id)
                  }}
                  onRemove={() => {
                    removeItem(item.item_id)
                  }}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}

      <TrackActions
        track={menuTrack}
        onClose={() => {
          setMenuTrack(null)
          setMenuItemId(null)
        }}
        onRemoveFromPlaylist={
          data.can_edit && menuItemId !== null
            ? () => {
                removeItem(menuItemId)
              }
            : undefined
        }
      />
      <SharePanel
        open={sharing}
        playlist={data}
        onClose={() => {
          setSharing(false)
        }}
      />
      <RenameDialog
        open={renaming}
        playlistId={data.id}
        current={data.name}
        onClose={() => {
          setRenaming(false)
        }}
      />
      <DeleteDialog
        open={deleting}
        playlistId={data.id}
        name={data.name}
        onClose={() => {
          setDeleting(false)
        }}
      />
    </section>
  )
}

function SortableRow({
  item,
  adder,
  index,
  onMenu,
  onPlay,
  onRemove,
}: {
  item: PlaylistItem
  /** Playlist partagée : qui a ajouté ce son. */
  adder: Person | null
  index: number
  onMenu: () => void
  onPlay: () => void
  onRemove: () => void
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.item_id })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={isDragging ? 'relative z-10 rounded-2xl bg-white/10 shadow-2xl shadow-black/40' : ''}
    >
      <TrackRow
        track={item.track}
        index={index}
        onMenu={onMenu}
        onPlay={onPlay}
        compactOnMobile
        handle={
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={t(`Déplacer ${item.track.title}`, `Move ${item.track.title}`)}
            className="grid size-11 shrink-0 cursor-grab touch-none place-items-center rounded-xl text-[var(--color-fg-muted)] hover:bg-white/8 active:cursor-grabbing"
          >
            <GripVertical className="size-5" />
          </button>
        }
        extra={
          <>
            {adder && (
              <span
                title={t(`Ajouté par ${adder.username}`, `Added by ${adder.username}`)}
                className="shrink-0"
              >
                <Avatar person={adder} className="size-6 text-xs" />
                <span className="sr-only">
                  {t(`Ajouté par ${adder.username}`, `Added by ${adder.username}`)}
                </span>
              </span>
            )}
            {/* Sur mobile, le retrait passe par le menu « … » : le titre garde la place. */}
            <span className="hidden sm:contents">
              <IconButton
                label={t(
                  `Retirer ${item.track.title} de la playlist`,
                  `Remove ${item.track.title} from playlist`,
                )}
                onClick={onRemove}
              >
                <X className="size-5" />
              </IconButton>
            </span>
          </>
        }
      />
    </div>
  )
}

function RenameDialog({
  open,
  playlistId,
  current,
  onClose,
}: {
  open: boolean
  playlistId: number
  current: string
  onClose: () => void
}) {
  const update = useUpdatePlaylist()
  const [name, setName] = useState(current)
  return (
    <Dialog open={open} onClose={onClose} title={t('Renommer la playlist', 'Rename playlist')}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          update.mutate(
            { id: playlistId, name: name.trim() },
            {
              onSuccess: onClose,
              onError: (err) => {
                toast.error(err.message)
              },
            },
          )
        }}
      >
        <input
          required
          aria-label={t('Nom de la playlist', 'Playlist name')}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
          }}
          className={inputClass}
        />
        <div className="flex justify-end gap-2">
          <GhostButton onClick={onClose}>{t('Annuler', 'Cancel')}</GhostButton>
          <PrimaryButton type="submit" disabled={!name.trim() || update.isPending}>
            {t('Renommer', 'Rename')}
          </PrimaryButton>
        </div>
      </form>
    </Dialog>
  )
}

function DeleteDialog({
  open,
  playlistId,
  name,
  onClose,
}: {
  open: boolean
  playlistId: number
  name: string
  onClose: () => void
}) {
  const remove = useDeletePlaylist()
  const navigate = useNavigate()
  return (
    <Dialog open={open} onClose={onClose} title={t('Supprimer la playlist ?', 'Delete playlist?')}>
      <p className="text-sm text-[var(--color-fg-muted)]">
        {t(
          `« ${name} » sera supprimée. Les morceaux restent dans ta bibliothèque.`,
          `“${name}” will be deleted. The tracks stay in your library.`,
        )}
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <GhostButton onClick={onClose}>{t('Annuler', 'Cancel')}</GhostButton>
        <button
          type="button"
          disabled={remove.isPending}
          onClick={() => {
            remove.mutate(playlistId, {
              onSuccess: () => {
                onClose()
                void navigate('/library/playlists')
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
    </Dialog>
  )
}

function VisibilityPicker({ playlistId, value }: { playlistId: number; value: Visibility }) {
  const update = useUpdatePlaylist()
  return (
    <div
      role="radiogroup"
      aria-label={t('Visibilité de la playlist', 'Playlist visibility')}
      className="mt-3 inline-flex gap-1 rounded-[var(--radius-pill)] bg-white/6 p-1"
    >
      {(['private', 'friends', 'public'] as const).map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          title={VISIBILITY_HINT[option]}
          disabled={update.isPending}
          onClick={() => {
            update.mutate(
              { id: playlistId, visibility: option },
              {
                onError: (e) => {
                  toast.error(e.message)
                },
              },
            )
          }}
          className={`press flex h-9 items-center gap-1.5 rounded-[var(--radius-pill)] px-3 text-xs font-medium transition-colors ${
            value === option
              ? 'bg-[var(--color-accent)] text-white'
              : 'text-[var(--color-fg-muted)] hover:bg-white/8 hover:text-[var(--color-fg)]'
          }`}
        >
          <VisibilityIcon value={option} />
          {VISIBILITY_LABEL[option]}
        </button>
      ))}
    </div>
  )
}
