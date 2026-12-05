import { Check, LogOut, UserPlus, X } from 'lucide-react'
import { useNavigate } from 'react-router'

import { useMe } from '@/features/auth/auth'
import { t } from '@/lib/i18n'
import { useFriends, useInvite, useRemoveMember } from '@/lib/queries'
import type { PlaylistDetail } from '@/lib/types'
import { toast } from '@/stores/toasts'
import { Avatar } from '@/ui/Avatar'
import { Dialog, GhostButton } from '@/ui/primitives'

/**
 * Partage d'une playlist (D-036). Créateur : inviter / retirer des comptes. Invité : voir qui
 * participe et quitter. Les invités ajoutent, retirent et réordonnent les sons.
 */
export function SharePanel({
  open,
  playlist,
  onClose,
}: {
  open: boolean
  playlist: PlaylistDetail
  onClose: () => void
}) {
  const me = useMe()
  const friendsQuery = useFriends()
  // Seuls les amis peuvent être invités (D-039).
  const people = { data: friendsQuery.data?.friends }
  const invite = useInvite()
  const remove = useRemoveMember()
  const navigate = useNavigate()
  const memberIds = new Set(playlist.members.map((m) => m.id))
  const fail = (e: Error) => {
    toast.error(e.message)
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        playlist.is_owner
          ? t('Partager la playlist', 'Share playlist')
          : t('Playlist partagée', 'Shared playlist')
      }
    >
      <p className="text-sm text-[var(--color-fg-muted)]">
        {playlist.is_owner
          ? t(
              'Les invités ajoutent, retirent et réordonnent les sons. Renommer, changer la photo et supprimer restent à toi.',
              'Guests can add, remove and reorder tracks. Only you can rename, change the photo or delete it.',
            )
          : t(
              `Créée par ${playlist.owner.username}. Tu peux ajouter, retirer et réordonner les sons.`,
              `Created by ${playlist.owner.username}. You can add, remove and reorder tracks.`,
            )}
      </p>
      <ul className="mt-4 max-h-80 space-y-1 overflow-y-auto">
        <PersonRow person={playlist.owner} note={t('Créateur', 'Creator')} />
        {playlist.is_owner
          ? (people.data ?? []).map((person) => {
              const member = memberIds.has(person.id)
              return (
                <PersonRow
                  key={person.id}
                  person={person}
                  note={member ? t('Invité', 'Guest') : undefined}
                  action={
                    member ? (
                      <GhostButton
                        disabled={remove.isPending}
                        onClick={() => {
                          remove.mutate(
                            { id: playlist.id, userId: person.id, leaving: false },
                            { onError: fail },
                          )
                        }}
                      >
                        <X aria-hidden="true" className="size-4" />
                        {t('Retirer', 'Remove')}
                      </GhostButton>
                    ) : (
                      <GhostButton
                        disabled={invite.isPending}
                        onClick={() => {
                          invite.mutate(
                            { id: playlist.id, username: person.username },
                            {
                              onSuccess: () => {
                                toast.success(
                                  t(`${person.username} est invité`, `${person.username} has been invited`),
                                )
                              },
                              onError: fail,
                            },
                          )
                        }}
                      >
                        <UserPlus aria-hidden="true" className="size-4" />
                        {t('Inviter', 'Invite')}
                      </GhostButton>
                    )
                  }
                />
              )
            })
          : playlist.members.map((person) => (
              <PersonRow
                key={person.id}
                person={person}
                note={person.id === me.data?.id ? t('Toi', 'You') : t('Invité', 'Guest')}
              />
            ))}
        {playlist.is_owner && people.data?.length === 0 && (
          <li className="px-2 py-3 text-sm text-[var(--color-fg-muted)]">
            {t(
              'Pas encore d’amis : ajoute-en depuis la page Amis.',
              'No friends yet: add some from the Friends page.',
            )}
          </li>
        )}
      </ul>
      <div className="mt-5 flex justify-between gap-2">
        {!playlist.is_owner && me.data ? (
          <GhostButton
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate(
                { id: playlist.id, userId: me.data?.id ?? 0, leaving: true },
                {
                  onSuccess: () => {
                    onClose()
                    toast.info(t(`Tu as quitté « ${playlist.name} »`, `You left “${playlist.name}”`))
                    void navigate('/library/playlists')
                  },
                  onError: fail,
                },
              )
            }}
          >
            <LogOut aria-hidden="true" className="size-4" />
            {t('Quitter la playlist', 'Leave playlist')}
          </GhostButton>
        ) : (
          <span />
        )}
        <GhostButton onClick={onClose}>
          <Check aria-hidden="true" className="size-4" />
          {t('Fermer', 'Close')}
        </GhostButton>
      </div>
    </Dialog>
  )
}

function PersonRow({
  person,
  note,
  action,
}: {
  person: PlaylistDetail['owner']
  note?: string | undefined
  action?: React.ReactNode
}) {
  return (
    <li className="flex min-h-14 items-center gap-3 rounded-2xl px-2 hover:bg-white/5">
      <Avatar person={person} className="size-10" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{person.username}</span>
        {note && <span className="block text-xs text-[var(--color-fg-muted)]">{note}</span>}
      </span>
      {action}
    </li>
  )
}
