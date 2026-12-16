import { Download, ListEnd, ListPlus, ListStart, Play, Plus, Radio } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { remote, type RemoteAction, type RemoteTarget } from '@/audio/remote'
import { t } from '@/lib/i18n'
import { useCreatePlaylist, usePlaylists } from '@/lib/queries'
import { toast } from '@/stores/toasts'
import { Dialog, Mosaic, PrimaryButton, inputClass } from '@/ui/primitives'

/**
 * Menu d'un son de la recherche ou des recommandations, « comme s'il était déjà téléchargé » :
 * l'action est retenue et s'exécute dès que le fichier est là (~10 s).
 */
export function RemoteActions({
  target: requested,
  onClose,
  onAction,
}: {
  target: RemoteTarget | null
  onClose: () => void
  /** Une action a été choisie (la recherche l'ajoute à son historique). */
  onAction?: (target: RemoteTarget) => void
}) {
  const [shown, setShown] = useState(requested)
  if (requested && requested !== shown) setShown(requested)
  const target = requested ?? shown
  const [picking, setPicking] = useState(false)
  const [lastRequested, setLastRequested] = useState(requested)
  if (requested !== lastRequested) {
    setLastRequested(requested)
    if (requested) setPicking(false) // chaque ouverture repart de la liste complète
  }

  const act = (action: RemoteAction) => {
    if (target) {
      remote(target, action)
      onAction?.(target)
    }
    onClose()
  }

  return (
    <Dialog
      open={requested !== null}
      onClose={onClose}
      title={picking ? t('Ajouter à une playlist', 'Add to playlist') : (target?.song.title ?? '')}
    >
      {target && !picking && (
        <div className="stagger space-y-1">
          <Item
            icon={<Play className="size-5" />}
            onClick={() => {
              act({ kind: 'play' })
            }}
          >
            {t('Lire', 'Play')}
          </Item>
          <Item
            icon={<Radio className="size-5" />}
            onClick={() => {
              act({ kind: 'radio' })
            }}
          >
            {t('Lancer la radio', 'Start radio')}
          </Item>
          <Item
            icon={<ListStart className="size-5" />}
            onClick={() => {
              act({ kind: 'next' })
            }}
          >
            {t('Lire ensuite', 'Play next')}
          </Item>
          <Item
            icon={<ListEnd className="size-5" />}
            onClick={() => {
              act({ kind: 'queue' })
            }}
          >
            {t('Ajouter à la file', 'Add to queue')}
          </Item>
          <Item
            icon={<ListPlus className="size-5" />}
            onClick={() => {
              setPicking(true)
            }}
          >
            {t('Ajouter à une playlist', 'Add to playlist')}
          </Item>
          {target.trackId === null && (
            <Item
              icon={<Download className="size-5" />}
              onClick={() => {
                act({ kind: 'download' })
              }}
            >
              {t('Télécharger', 'Download')}
            </Item>
          )}
        </div>
      )}
      {target && picking && (
        <PlaylistPicker
          onPick={(playlistId, name) => {
            act({ kind: 'playlist', playlistId, name })
          }}
        />
      )}
    </Dialog>
  )
}

function Item({ icon, children, onClick }: { icon: ReactNode; children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="press flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left hover:bg-white/8"
    >
      <span aria-hidden="true" className="grid size-9 place-items-center rounded-xl bg-white/5">
        {icon}
      </span>
      {children}
    </button>
  )
}

function PlaylistPicker({ onPick }: { onPick: (id: number, name: string) => void }) {
  const playlists = usePlaylists()
  const create = useCreatePlaylist()
  const [name, setName] = useState('')
  return (
    <div className="space-y-4">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          create.mutate(name.trim(), {
            onSuccess: (p) => {
              onPick(p.id, p.name)
            },
            onError: (err) => {
              toast.error(err.message)
            },
          })
        }}
      >
        <input
          aria-label={t('Nom de la nouvelle playlist', 'New playlist name')}
          placeholder={t('Nouvelle playlist', 'New playlist')}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
          }}
          className={`${inputClass} flex-1`}
        />
        <PrimaryButton type="submit" disabled={!name.trim() || create.isPending}>
          <Plus aria-hidden="true" className="size-4" />
          {t('Créer', 'Create')}
        </PrimaryButton>
      </form>
      <ul className="stagger max-h-72 space-y-1 overflow-y-auto">
        {playlists.data?.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => {
                onPick(p.id, p.name)
              }}
              className="press flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 text-left hover:bg-white/8"
            >
              <Mosaic urls={p.cover_urls} image={p.image_small_url} className="size-11" />
              <span className="truncate">{p.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
