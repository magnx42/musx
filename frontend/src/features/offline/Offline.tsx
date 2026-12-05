import { CloudOff, Download, HardDriveDownload, LoaderCircle, Trash2, WifiOff } from 'lucide-react'
import { useEffect, useState } from 'react'

import {
  clearOffline,
  downloadPlaylist,
  offlineSupported,
  removePlaylist,
  storageUse,
  useOffline,
  useOfflineChoice,
  type OfflineSource,
  type StorageUse,
} from '@/lib/offline'
import { toast } from '@/stores/toasts'
import { Dialog, GhostButton } from '@/ui/primitives'
import { t } from '@/lib/i18n'

function size(bytes: number): string {
  if (bytes >= 1e9) {
    const gb = (bytes / 1e9).toFixed(1)
    return t(`${gb.replace('.', ',')} Go`, `${gb} GB`)
  }
  const mb = String(Math.round(bytes / 1e6))
  return t(`${mb} Mo`, `${mb} MB`)
}

/** Confirmation avant d'effacer des téléchargements : on ne perd pas des Go d'un tap distrait. */
function ConfirmErase({
  open,
  title,
  body,
  action,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  body: string
  action: string
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={open} onClose={onCancel} title={title}>
      <p className="text-sm text-[var(--color-fg-muted)]">{body}</p>
      <div className="mt-5 flex justify-end gap-2">
        <GhostButton onClick={onCancel}>{t('Annuler', 'Cancel')}</GhostButton>
        <button
          type="button"
          onClick={onConfirm}
          className="inline-flex h-11 items-center rounded-[var(--radius-pill)] bg-[var(--color-danger)] px-5 text-sm font-medium text-black hover:brightness-110"
        >
          {action}
        </button>
      </div>
    </Dialog>
  )
}

/** Bouton d'une playlist : la télécharger sur cet appareil, voir où on en est, la retirer. */
export function OfflineToggle({ playlistId, name }: { playlistId: OfflineSource; name: string }) {
  const chosen = useOfflineChoice((s) => s.playlists.includes(playlistId))
  const toggle = useOfflineChoice((s) => s.toggle)
  const progress = useOffline((s) => s.progress[String(playlistId)])
  const [confirming, setConfirming] = useState(false)

  if (progress) {
    return (
      <span
        role="status"
        className="flex h-11 items-center gap-2 rounded-[var(--radius-pill)] bg-white/8 px-4 text-sm tabular-nums"
      >
        <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
        {t('Téléchargement', 'Downloading')} {progress.done}/{progress.total}
      </span>
    )
  }
  const erase = () => {
    setConfirming(false)
    toggle(playlistId, false)
    void removePlaylist(playlistId).then(() => {
      toast.info(
        t(`« ${name} » n’est plus disponible hors ligne`, `“${name}” is no longer available offline`),
      )
    })
  }
  return (
    <>
      <GhostButton
        onClick={() => {
          if (chosen) {
            setConfirming(true)
            return
          }
          toggle(playlistId, true)
          downloadPlaylist(playlistId)
            .then((result) => {
              if (result.failed)
                toast.error(
                  t(
                    `${String(result.failed)} morceau(x) non téléchargé(s) : réessaie plus tard`,
                    result.failed > 1
                      ? `${String(result.failed)} tracks not downloaded: try again later`
                      : `1 track not downloaded: try again later`,
                  ),
                )
              else toast.success(t(`« ${name} » est disponible hors ligne`, `“${name}” is available offline`))
            })
            .catch((e: unknown) => {
              toggle(playlistId, false)
              toast.error(e instanceof Error ? e.message : String(e))
            })
        }}
      >
        {chosen ? (
          <>
            <HardDriveDownload aria-hidden="true" className="size-4 text-emerald-300" />
            {t('Hors ligne', 'Offline')}
          </>
        ) : (
          <>
            <Download aria-hidden="true" className="size-4" />
            {t('Télécharger', 'Download')}
          </>
        )}
      </GhostButton>
      <ConfirmErase
        open={confirming}
        title={t('Supprimer le téléchargement ?', 'Remove download?')}
        body={t(
          `« ${name} » ne sera plus disponible hors ligne : ses morceaux seront effacés de cet appareil. La playlist et ses morceaux restent dans ta bibliothèque.`,
          `“${name}” will no longer be available offline: its tracks will be erased from this device. The playlist and its tracks stay in your library.`,
        )}
        action={t('Supprimer de l’appareil', 'Remove from device')}
        onCancel={() => {
          setConfirming(false)
        }}
        onConfirm={erase}
      />
    </>
  )
}

/** Bandeau quand la connexion manque. */
export function OfflineBanner() {
  const online = useOffline((s) => s.online)
  if (online) return null
  return (
    <div
      role="status"
      className="glass-bar fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-2 border-x-0 border-t-0 px-4 py-2 pt-[var(--edge-top)] text-sm"
    >
      <WifiOff aria-hidden="true" className="size-4 text-[var(--color-pink-300)]" />
      {t(
        'Hors connexion : tes playlists téléchargées restent disponibles',
        'Offline: your downloaded playlists are still available',
      )}
    </div>
  )
}

/** Réglages : espace utilisé, tout effacer. */
export function OfflineSection() {
  const count = useOfflineChoice((s) => s.playlists.length)
  const [use, setUse] = useState<StorageUse | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    let alive = true
    void storageUse().then((value) => {
      if (alive) setUse(value)
    })
    return () => {
      alive = false
    }
  }, [refresh, count])

  return (
    <section
      aria-labelledby="offline-title"
      className="glass space-y-3 rounded-[var(--radius-card)] p-5 md:p-6"
    >
      <h2 id="offline-title" className="text-lg font-semibold">
        {t('Hors ligne', 'Offline')}
      </h2>
      <p className="text-sm text-[var(--color-fg-muted)]">
        {t(
          'Sur une playlist, « Télécharger » la garde sur cet appareil (son d’origine, automix compris) pour l’écouter sans connexion.',
          'On a playlist, “Download” keeps it on this device (original sound, automix included) so you can listen without a connection.',
        )}
        {!offlineSupported() &&
          t(
            ' Disponible dans l’app installée (ou en HTTPS) : pas ici.',
            ' Available in the installed app (or over HTTPS): not here.',
          )}
      </p>
      <p className="text-sm">
        {t(
          `${String(count)} playlist${count > 1 ? 's' : ''} téléchargée${count > 1 ? 's' : ''}`,
          `${String(count)} playlist${count > 1 ? 's' : ''} downloaded`,
        )}
        {use
          ? t(
              ` · ${size(use.used)} utilisés sur ${size(use.quota)}`,
              ` · ${size(use.used)} used of ${size(use.quota)}`,
            )
          : ''}
        {use && !use.persisted && count > 0
          ? t(
              ' · stockage non garanti (le navigateur peut le vider)',
              ' · storage not guaranteed (the browser may clear it)',
            )
          : ''}
      </p>
      {count > 0 && (
        <GhostButton
          onClick={() => {
            setConfirming(true)
          }}
        >
          <Trash2 aria-hidden="true" className="size-4" />
          {t('Tout effacer', 'Clear all')}
        </GhostButton>
      )}
      <ConfirmErase
        open={confirming}
        title={t('Effacer tous les téléchargements ?', 'Clear all downloads?')}
        body={t(
          `${String(count)} playlist${count > 1 ? 's' : ''}${use ? ` (${size(use.used)})` : ''} ne ser${count > 1 ? 'ont' : 'a'} plus disponible${count > 1 ? 's' : ''} hors ligne sur cet appareil. Il faudra les retélécharger. Tes playlists et ta bibliothèque ne changent pas.`,
          `${String(count)} playlist${count > 1 ? 's' : ''}${use ? ` (${size(use.used)})` : ''} will no longer be available offline on this device. You will have to download them again. Your playlists and library are unchanged.`,
        )}
        action={t('Tout effacer', 'Clear all')}
        onCancel={() => {
          setConfirming(false)
        }}
        onConfirm={() => {
          setConfirming(false)
          void clearOffline().then(() => {
            setRefresh((n) => n + 1)
            toast.info(t('Téléchargements effacés de cet appareil', 'Downloads cleared from this device'))
          })
        }}
      />
      {count === 0 && (
        <p className="flex items-center gap-2 text-xs text-[var(--color-fg-muted)]">
          <CloudOff aria-hidden="true" className="size-4" />
          {t('Rien de téléchargé pour l’instant.', 'Nothing downloaded yet.')}
        </p>
      )}
    </section>
  )
}
