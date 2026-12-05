import { Headphones, LogOut, UserPlus, X } from 'lucide-react'
import { useState } from 'react'

import { inviteToListen, joinTogether, leaveTogether, useTogether } from '@/audio/together'
import { useMe } from '@/features/auth/auth'
import { useFriends } from '@/lib/queries'
import { t } from '@/lib/i18n'
import type { Person } from '@/lib/types'
import { toast } from '@/stores/toasts'
import { Avatar } from '@/ui/Avatar'
import { Dialog, GhostButton, PrimaryButton } from '@/ui/primitives'

/** Bouton du lecteur : ouvre l'écoute ensemble ; montre qui écoute quand une session tourne. */
export function TogetherButton({ className = '' }: { className?: string }) {
  const session = useTogether((s) => s.session)
  const me = useMe().data
  const [open, setOpen] = useState(false)
  const others = session?.members.filter((m) => m.id !== me?.id) ?? []
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true)
        }}
        aria-label={
          others.length
            ? t(
                `Écoute avec ${others.map((m) => m.username).join(', ')}`,
                `Listening with ${others.map((m) => m.username).join(', ')}`,
              )
            : t('Écouter ensemble', 'Listen together')
        }
        title={t('Écouter ensemble', 'Listen together')}
        className={`press relative flex h-11 min-w-11 items-center justify-center gap-1 rounded-full px-1.5 transition-colors hover:bg-white/8 ${
          others.length
            ? 'bg-[var(--color-accent)]/20 text-[var(--color-pink-300)]'
            : 'text-[var(--color-fg-muted)]'
        } ${className}`}
      >
        {others.length ? (
          <span className="flex -space-x-2">
            {others.slice(0, 3).map((person) => (
              <Avatar
                key={person.id}
                person={person}
                className="size-8 text-xs ring-2 ring-[var(--color-night-950)]"
              />
            ))}
          </span>
        ) : (
          <Headphones aria-hidden="true" className="size-5" />
        )}
      </button>
      <TogetherDialog
        open={open}
        onClose={() => {
          setOpen(false)
        }}
      />
    </>
  )
}

function TogetherDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const session = useTogether((s) => s.session)
  const me = useMe().data
  const friendsQuery = useFriends()
  // Seuls les amis peuvent être invités (D-039).
  const people = { data: friendsQuery.data?.friends }
  const [busy, setBusy] = useState(false)
  const members = new Set(session?.members.map((m) => m.id) ?? [])
  const invited = new Set(session?.invited ?? [])

  async function run(action: () => Promise<unknown>, done?: string) {
    setBusy(true)
    try {
      await action()
      if (done) toast.success(done)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={t('Écouter ensemble', 'Listen together')}>
      <p className="text-sm text-[var(--color-fg-muted)]">
        {t(
          'Tout le monde entend la même chose au même moment : lecture, pause, morceau suivant, déplacement dans le morceau, file d’attente. Chacun peut tout contrôler.',
          'Everyone hears the same thing at the same time: play, pause, next track, seeking, queue. Anyone can control everything.',
        )}
      </p>
      <ul className="mt-4 max-h-80 space-y-1 overflow-y-auto">
        {session?.members.map((person) => (
          <PersonRow
            key={person.id}
            person={person}
            note={
              person.id === me?.id
                ? session.host.id === person.id
                  ? t('Toi · hôte', 'You · host')
                  : t('Toi', 'You')
                : session.host.id === person.id
                  ? t('Hôte · en écoute', 'Host · listening')
                  : t('En écoute', 'Listening')
            }
          />
        ))}
        {(people.data ?? [])
          .filter((person) => !members.has(person.id))
          .map((person) => (
            <PersonRow
              key={person.id}
              person={person}
              note={invited.has(person.username) ? t('Invitation envoyée', 'Invite sent') : undefined}
              action={
                <GhostButton
                  disabled={busy}
                  onClick={() => {
                    void run(
                      () => inviteToListen(person.username),
                      t(`Invitation envoyée à ${person.username}`, `Invite sent to ${person.username}`),
                    )
                  }}
                >
                  <UserPlus aria-hidden="true" className="size-4" />
                  {invited.has(person.username) ? t('Relancer', 'Invite again') : t('Inviter', 'Invite')}
                </GhostButton>
              }
            />
          ))}
        {people.data?.length === 0 && (
          <li className="px-2 py-3 text-sm text-[var(--color-fg-muted)]">
            {t(
              'Pas encore d’amis : ajoute-en depuis la page Amis.',
              'No friends yet: add some from the Friends page.',
            )}
          </li>
        )}
      </ul>
      <div className="mt-5 flex justify-between gap-2">
        {session ? (
          <GhostButton
            disabled={busy}
            onClick={() => {
              void run(
                async () => {
                  await leaveTogether()
                  onClose()
                },
                t('Écoute ensemble terminée', 'Listening together ended'),
              )
            }}
          >
            <LogOut aria-hidden="true" className="size-4" />
            {t('Quitter l’écoute', 'Leave session')}
          </GhostButton>
        ) : (
          <span />
        )}
        <GhostButton onClick={onClose}>{t('Fermer', 'Close')}</GhostButton>
      </div>
    </Dialog>
  )
}

function PersonRow({
  person,
  note,
  action,
}: {
  person: Person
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

/** Invitation reçue : bandeau au-dessus du lecteur (le toucher débloque aussi l'audio sur iOS). */
export function TogetherInviteBanner() {
  const invite = useTogether((s) => s.invite)
  const [busy, setBusy] = useState(false)
  if (!invite) return null
  return (
    <div
      role="alert"
      className="glass sheet-in fixed inset-x-3 bottom-[calc(var(--space-player-mobile)+0.5rem)] z-40 mx-auto flex max-w-md items-center gap-3 rounded-[var(--radius-card)] p-3 shadow-2xl shadow-black/50 md:bottom-[calc(var(--space-player-desktop)+0.5rem)]"
    >
      <Avatar person={invite.from} className="size-11" />
      <p className="min-w-0 flex-1 text-sm">
        <span className="font-medium">{invite.from.username}</span>
        {t(' t’invite à écouter ensemble', ' invites you to listen together')}
      </p>
      <PrimaryButton
        disabled={busy}
        onClick={() => {
          if (busy) return
          setBusy(true)
          joinTogether(invite.sessionId)
            .catch((error: unknown) => {
              toast.error(error instanceof Error ? error.message : String(error))
              useTogether.setState({ invite: null })
            })
            .finally(() => {
              setBusy(false)
            })
        }}
      >
        {t('Rejoindre', 'Join')}
      </PrimaryButton>
      <button
        type="button"
        aria-label={t('Ignorer l’invitation', 'Dismiss invite')}
        onClick={() => {
          useTogether.setState({ invite: null })
        }}
        className="press grid size-11 shrink-0 place-items-center rounded-full hover:bg-white/8"
      >
        <X aria-hidden="true" className="size-5" />
      </button>
    </div>
  )
}
