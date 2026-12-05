import { Check, UserPlus, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import { useAcceptFriend, useFriends, usePeople, useRemoveFriend, useSendFriendRequest } from '@/lib/queries'
import type { Person } from '@/lib/types'
import { toast } from '@/stores/toasts'
import { Avatar } from '@/ui/Avatar'
import { GhostButton, PrimaryButton, inputClass } from '@/ui/primitives'
import { t } from '@/lib/i18n'

/** Amis (D-039) : demandes reçues, amis, demandes envoyées, et les autres comptes du serveur. */
export function FriendsPage() {
  const friends = useFriends()
  const people = usePeople()
  const send = useSendFriendRequest()
  const accept = useAcceptFriend()
  const remove = useRemoveFriend()
  const [username, setUsername] = useState('')
  const fail = (e: Error) => {
    toast.error(e.message)
  }
  const data = friends.data
  const known = new Set([
    ...(data?.friends ?? []).map((p) => p.id),
    ...(data?.incoming ?? []).map((r) => r.user.id),
    ...(data?.outgoing ?? []).map((r) => r.user.id),
  ])
  const others = (people.data ?? []).filter((p) => !known.has(p.id))

  return (
    <section className="max-w-2xl space-y-8">
      <header>
        <p className="text-xs font-medium tracking-[0.2em] text-[var(--color-pink-300)] uppercase">
          {t('Social', 'Social')}
        </p>
        <h1 className="display mt-1 text-[2.75rem] md:text-6xl">{t('Amis', 'Friends')}</h1>
      </header>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          send.mutate(username.trim(), {
            onSuccess: () => {
              toast.success(t(`Demande envoyée à ${username.trim()}`, `Request sent to ${username.trim()}`))
              setUsername('')
            },
            onError: fail,
          })
        }}
      >
        <input
          aria-label={t('Pseudo de l’ami à ajouter', 'Username of the friend to add')}
          placeholder={t('Pseudo à ajouter', 'Username to add')}
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => {
            setUsername(e.target.value)
          }}
          className={`${inputClass} min-w-0 flex-1`}
        />
        <PrimaryButton type="submit" disabled={!username.trim() || send.isPending}>
          <UserPlus aria-hidden="true" className="size-4" />
          {t('Ajouter', 'Add')}
        </PrimaryButton>
      </form>

      {data && data.incoming.length > 0 && (
        <Group title={t('Demandes reçues', 'Friend requests')}>
          {data.incoming.map((r) => (
            <PersonRow key={r.id} person={r.user}>
              <PrimaryButton
                disabled={accept.isPending}
                onClick={() => {
                  accept.mutate(r.id, { onError: fail })
                }}
              >
                <Check aria-hidden="true" className="size-4" />
                {t('Accepter', 'Accept')}
              </PrimaryButton>
              <GhostButton
                onClick={() => {
                  remove.mutate(r.user.id, { onError: fail })
                }}
              >
                {t('Refuser', 'Decline')}
              </GhostButton>
            </PersonRow>
          ))}
        </Group>
      )}

      <Group title={`${t('Mes amis', 'My friends')}${data ? ` · ${String(data.friends.length)}` : ''}`}>
        {data?.friends.length === 0 && (
          <li className="px-2 py-3 text-sm text-[var(--color-fg-muted)]">
            {t('Pas encore d’amis : ajoute un pseudo ci-dessus.', 'No friends yet: add a username above.')}
          </li>
        )}
        {data?.friends.map((person) => (
          <PersonRow key={person.id} person={person}>
            <GhostButton
              onClick={() => {
                remove.mutate(person.id, {
                  onSuccess: () => {
                    toast.info(
                      t(
                        `${person.username} n’est plus ton ami`,
                        `${person.username} is no longer your friend`,
                      ),
                    )
                  },
                  onError: fail,
                })
              }}
            >
              <X aria-hidden="true" className="size-4" />
              {t('Retirer', 'Remove')}
            </GhostButton>
          </PersonRow>
        ))}
      </Group>

      {data && data.outgoing.length > 0 && (
        <Group title={t('Demandes envoyées', 'Sent requests')}>
          {data.outgoing.map((r) => (
            <PersonRow key={r.id} person={r.user} note={t('En attente', 'Pending')}>
              <GhostButton
                onClick={() => {
                  remove.mutate(r.user.id, { onError: fail })
                }}
              >
                {t('Annuler', 'Cancel')}
              </GhostButton>
            </PersonRow>
          ))}
        </Group>
      )}

      {others.length > 0 && (
        <Group title={t('Sur ce serveur', 'On this server')}>
          {others.map((person) => (
            <PersonRow key={person.id} person={person}>
              <GhostButton
                disabled={send.isPending}
                onClick={() => {
                  send.mutate(person.username, {
                    onSuccess: () => {
                      toast.success(
                        t(`Demande envoyée à ${person.username}`, `Request sent to ${person.username}`),
                      )
                    },
                    onError: fail,
                  })
                }}
              >
                <UserPlus aria-hidden="true" className="size-4" />
                {t('Ajouter', 'Add')}
              </GhostButton>
            </PersonRow>
          ))}
        </Group>
      )}
    </section>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="mb-2 text-sm font-medium text-[var(--color-fg-muted)]">{title}</h2>
      <ul className="glass space-y-1 rounded-[var(--radius-card)] p-2">{children}</ul>
    </section>
  )
}

function PersonRow({ person, note, children }: { person: Person; note?: string; children: React.ReactNode }) {
  return (
    <li className="flex min-h-16 items-center gap-3 rounded-2xl px-2">
      <Link
        to={`/u/${person.username}`}
        className="press flex min-w-0 flex-1 items-center gap-3 rounded-2xl py-2 hover:bg-white/5"
      >
        <Avatar person={person} className="size-11" />
        <span className="min-w-0">
          <span className="block truncate font-medium">{person.username}</span>
          {note && <span className="block text-xs text-[var(--color-fg-muted)]">{note}</span>}
        </span>
      </Link>
      <span className="flex shrink-0 gap-1">{children}</span>
    </li>
  )
}
