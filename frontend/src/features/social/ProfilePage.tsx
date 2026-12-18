import { Check, Lock, UserPlus, Users } from 'lucide-react'
import { Link, useParams } from 'react-router'

import { useAcceptFriend, useProfile, useRemoveFriend, useSendFriendRequest } from '@/lib/queries'
import { VISIBILITY_LABEL } from '@/lib/visibility'
import { VisibilityIcon } from '@/ui/VisibilityIcon'
import { plural } from '@/lib/format'
import { toast } from '@/stores/toasts'
import { Avatar } from '@/ui/Avatar'
import { Cover, EmptyState, GhostButton, Mosaic, PrimaryButton, Skeleton } from '@/ui/primitives'
import { t } from '@/lib/i18n'

import { ListeningCard } from './Listening'
import { sinceLabel } from './since'

/** Profil d'un compte (D-039) : artistes préférés et playlists, selon sa confidentialité. */
export function ProfilePage() {
  const username = useParams().username ?? ''
  const profile = useProfile(username)
  const send = useSendFriendRequest()
  const accept = useAcceptFriend()
  const remove = useRemoveFriend()
  const fail = (e: Error) => {
    toast.error(e.message)
  }

  if (profile.isPending) return <Skeleton className="h-64 w-full" />
  if (profile.isError)
    return (
      <EmptyState
        title={t('Profil introuvable', 'Profile not found')}
        body={t('Ce compte n’existe pas ou plus.', 'This account doesn’t exist (anymore).')}
      />
    )
  const p = profile.data

  return (
    <section className="space-y-10">
      <header className="flex flex-col items-center gap-5 pt-4 text-center sm:flex-row sm:items-end sm:text-left">
        <Avatar
          person={p.user}
          large
          className="cover-in size-36 text-5xl shadow-2xl shadow-black/50 md:size-44"
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-[0.2em] text-[var(--color-pink-300)] uppercase">
            {t('Profil', 'Profile')}
          </p>
          <h1 className="display mt-1 text-5xl break-words md:text-7xl">{p.user.username}</h1>
          <p className="mt-2 text-sm text-[var(--color-fg-muted)]">
            {plural(p.friend_count, t('ami', 'friend'), t('amis', 'friends'))} ·{' '}
            {plural(p.playlists.length, 'playlist', 'playlists')}
          </p>
        </div>
        <div className="flex gap-2">
          {p.relation === 'none' && (
            <PrimaryButton
              disabled={send.isPending}
              onClick={() => {
                send.mutate(p.user.username, { onError: fail })
              }}
            >
              <UserPlus aria-hidden="true" className="size-4" />
              {t('Ajouter en ami', 'Add friend')}
            </PrimaryButton>
          )}
          {p.relation === 'incoming' && p.request_id !== null && (
            <PrimaryButton
              onClick={() => {
                if (p.request_id !== null) accept.mutate(p.request_id, { onError: fail })
              }}
            >
              <Check aria-hidden="true" className="size-4" />
              {t('Accepter la demande', 'Accept request')}
            </PrimaryButton>
          )}
          {p.relation === 'outgoing' && (
            <GhostButton
              onClick={() => {
                remove.mutate(p.user.id, { onError: fail })
              }}
            >
              {t('Demande envoyée · annuler', 'Request sent · cancel')}
            </GhostButton>
          )}
          {p.relation === 'friend' && (
            <span className="flex h-11 items-center gap-1.5 rounded-[var(--radius-pill)] bg-white/8 px-4 text-sm">
              <Users aria-hidden="true" className="size-4 text-[var(--color-pink-300)]" />
              {t('Ami', 'Friend')}
            </span>
          )}
          {p.relation === 'self' && (
            <Link to="/settings">
              <GhostButton>{t('Modifier mon profil', 'Edit my profile')}</GhostButton>
            </Link>
          )}
        </div>
      </header>

      {p.listening?.now ? (
        <ListeningCard activity={p.listening} className="max-w-md" />
      ) : (
        p.listening?.last && (
          <p className="flex items-center gap-3 text-sm text-[var(--color-fg-muted)]">
            <Cover
              src={p.listening.last.track.cover_small_url ?? p.listening.last.track.cover_url}
              className="size-10"
              rounded="rounded-lg"
            />
            <span className="min-w-0">
              <span className="block">
                {t('Dernière écoute', 'Last listened')} · {sinceLabel(p.listening.last.played_at)}
              </span>
              <span className="block truncate text-[var(--color-fg)]">
                {p.listening.last.track.title} · {p.listening.last.track.artist}
              </span>
            </span>
          </p>
        )
      )}

      <section aria-label={t('Artistes préférés', 'Favorite artists')}>
        <h2 className="display mb-4 text-[1.75rem] md:text-4xl">
          {t('Artistes préférés', 'Favorite artists')}
        </h2>
        {!p.profile_visible ? (
          <p className="flex items-center gap-2 text-sm text-[var(--color-fg-muted)]">
            <Lock aria-hidden="true" className="size-4" />
            {t(
              `${p.user.username} garde ses écoutes pour ${p.relation === 'friend' ? 'lui' : 'ses amis'}.`,
              p.relation === 'friend'
                ? `${p.user.username} keeps their listening to themselves.`
                : `${p.user.username} only shares their listening with friends.`,
            )}
          </p>
        ) : p.top_artists.length === 0 ? (
          <p className="text-sm text-[var(--color-fg-muted)]">
            {t('Pas encore assez d’écoutes.', 'Not enough listening yet.')}
          </p>
        ) : (
          <ul className="-mx-3 flex gap-5 overflow-x-auto px-3 pb-2 [scrollbar-width:none]">
            {p.top_artists.map((artist, i) => (
              <li
                key={artist.name}
                className="rise-in w-28 shrink-0 text-center"
                style={{ ['--i' as string]: i }}
              >
                <Link to={`/library/artist/${encodeURIComponent(artist.name)}`} className="press group block">
                  <Cover
                    src={artist.cover_url}
                    rounded="rounded-full"
                    className="aspect-square w-full shadow-xl shadow-black/40 transition-transform duration-300 group-hover:-translate-y-1"
                  />
                  <span className="mt-2 block truncate text-sm font-medium">{artist.name}</span>
                  <span className="block text-xs text-[var(--color-fg-muted)]">
                    {plural(artist.plays, t('écoute', 'play'), t('écoutes', 'plays'))}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Playlists">
        <h2 className="display mb-4 text-[1.75rem] md:text-4xl">Playlists</h2>
        {p.playlists.length === 0 ? (
          <p className="text-sm text-[var(--color-fg-muted)]">
            {t('Aucune playlist visible.', 'No visible playlists.')}
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {p.playlists.map((playlist, i) => (
              <li key={playlist.id} className="rise-in" style={{ ['--i' as string]: i }}>
                <Link to={`/playlists/${String(playlist.id)}`} className="press group block">
                  <Mosaic
                    urls={playlist.cover_urls}
                    image={playlist.image_url}
                    className="aspect-square w-full shadow-xl shadow-black/40 transition-transform duration-300 group-hover:-translate-y-1"
                  />
                  <p className="mt-2 truncate font-medium">{playlist.name}</p>
                  <p className="flex items-center gap-1.5 text-sm text-[var(--color-fg-muted)]">
                    <VisibilityIcon value={playlist.visibility} />
                    {VISIBILITY_LABEL[playlist.visibility]} ·{' '}
                    {plural(playlist.track_count, t('morceau', 'track'), t('morceaux', 'tracks'))}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  )
}
