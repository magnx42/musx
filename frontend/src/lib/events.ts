import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

import { toast } from '@/stores/toasts'

import { receiveCommand, receiveTvState } from '@/audio/cast'
import { karaokeReady } from '@/audio/karaoke'
import { player } from '@/audio/controller'
import { receiveInvite, receiveSession, resyncTogether, type TogetherSession } from '@/audio/together'

import { keys, upsertJob } from './queries'
import type { ServerEvent } from './types'
import { t } from './i18n'

/**
 * Abonnement SSE aux événements du compte (progression, ajouts, imports) : met à jour le cache
 * TanStack Query sans polling. EventSource se reconnecte seul (délai envoyé par le serveur).
 */
export function useServerEvents(enabled: boolean) {
  const client = useQueryClient()

  useEffect(() => {
    if (!enabled) return
    const source = new EventSource('/api/events', { withCredentials: true })

    // (Re)connexion : les événements émis pendant la coupure (redémarrage du serveur, réseau
    // mobile) sont perdus ; on relit l'état plutôt que d'afficher un téléchargement figé.
    source.onopen = () => {
      resyncTogether()
      void client.invalidateQueries({ queryKey: keys.downloads })
      void client.invalidateQueries({ queryKey: ['search'] })
      void client.invalidateQueries({ queryKey: ['listening'] })
    }

    source.onmessage = (message: MessageEvent<string>) => {
      let event: ServerEvent
      try {
        event = JSON.parse(message.data) as ServerEvent
      } catch {
        return
      }
      switch (event.type) {
        case 'job': {
          upsertJob(client, event.job)
          if (event.job.status === 'error')
            toast.error(
              t(
                `${event.job.title} : ${event.job.error ?? 'échec'}`,
                `${event.job.title}: ${event.job.error ?? 'failed'}`,
              ),
            )
          if (['done', 'duplicate', 'error'].includes(event.job.status)) {
            void client.invalidateQueries({ queryKey: ['search'] })
          }
          break
        }
        case 'track': {
          toast.success(t(`Ajouté : ${event.track.title}`, `Added: ${event.track.title}`))
          for (const key of [keys.tracksAll, keys.artists, keys.albums, keys.playlists]) {
            void client.invalidateQueries({ queryKey: key })
          }
          break
        }
        case 'analysis': {
          // Silencieux : tempo/tonalité à jour dans les listes, et automix dès la 1re écoute.
          void client.invalidateQueries({ queryKey: keys.tracksAll })
          player.trackAnalyzed(event.track)
          break
        }
        case 'together': {
          receiveSession(event.session as TogetherSession)
          break
        }
        case 'together-invite': {
          receiveInvite({ sessionId: event.session_id, from: event.from })
          break
        }
        case 'friend-request': {
          toast.info(
            t(
              `${event.from.username} veut t’ajouter en ami (menu du compte → Amis)`,
              `${event.from.username} wants to add you as a friend (account menu → Friends)`,
            ),
          )
          void client.invalidateQueries({ queryKey: ['friends'] })
          break
        }
        case 'friend-accepted': {
          toast.success(
            t(
              `${event.by.username} a accepté ta demande d’ami`,
              `${event.by.username} accepted your friend request`,
            ),
          )
          void client.invalidateQueries({ queryKey: ['friends'] })
          void client.invalidateQueries({ queryKey: ['profile'] })
          break
        }
        case 'listening': {
          void client.invalidateQueries({ queryKey: ['listening'] })
          void client.invalidateQueries({ queryKey: ['profile'] })
          break
        }
        case 'cast-command': {
          void receiveCommand(event.device_id, event.command, event.args)
          break
        }
        case 'cast-state': {
          receiveTvState(event.device_id, event as unknown as Parameters<typeof receiveTvState>[1])
          break
        }
        case 'karaoke': {
          karaokeReady(event.track)
          break
        }
        case 'import': {
          if (event.error)
            toast.error(t(`Import impossible : ${event.error}`, `Import failed: ${event.error}`))
          else if (event.resolved !== undefined && event.total !== undefined) {
            toast.info(
              t(
                `Import : ${event.resolved}/${event.total} morceaux trouvés`,
                `Import: ${event.resolved}/${event.total} tracks found`,
              ),
            )
          } else if (event.playlist_id !== undefined && event.total !== undefined) {
            toast.info(
              t(
                `Playlist importée : ${event.total} morceaux en file`,
                `Playlist imported: ${event.total} tracks queued`,
              ),
            )
            void client.invalidateQueries({ queryKey: keys.playlists })
          }
          break
        }
      }
    }

    return () => {
      source.close()
    }
  }, [client, enabled])
}
