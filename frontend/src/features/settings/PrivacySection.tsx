import { Bell, BellOff } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useMe, useProfileVisibility, useShareListening } from '@/features/auth/auth'
import { disablePush, enablePush, pushState, type PushState } from '@/lib/push'
import type { Visibility } from '@/lib/types'
import { VISIBILITY_HINT, VISIBILITY_LABEL } from '@/lib/visibility'
import { toast } from '@/stores/toasts'
import { GhostButton, PrimaryButton } from '@/ui/primitives'
import { VisibilityIcon } from '@/ui/VisibilityIcon'
import { t } from '@/lib/i18n'

function pushText(state: PushState): string {
  switch (state) {
    case 'on':
      return t(
        'Activées sur cet appareil : demandes d’ami, invitations à écouter ensemble.',
        'On for this device: friend requests, invitations to listen together.',
      )
    case 'off':
      return t('Désactivées sur cet appareil.', 'Off for this device.')
    case 'denied':
      return t(
        'Bloquées dans les réglages du navigateur (ou de l’iPhone) pour musX.',
        'Blocked for musX in your browser (or iPhone) settings.',
      )
    case 'unsupported':
      return t(
        'Indisponibles ici. Sur iPhone : installe musX sur l’écran d’accueil (Partager → Sur l’écran d’accueil), ouvre-la depuis l’icône, puis reviens ici.',
        'Not available here. On iPhone: add musX to your Home Screen (Share → Add to Home Screen), open it from the icon, then come back here.',
      )
  }
}

/** Confidentialité du profil (D-039) et notifications de cet appareil (D-040). */
export function PrivacySection() {
  const me = useMe()
  const visibility = useProfileVisibility()
  const shareListening = useShareListening()
  // Optimiste : la case bascule tout de suite (dans le même rendu que le clic), la réponse
  // du serveur confirme ; en cas d'échec elle revient à l'état enregistré.
  const [optimistic, setOptimistic] = useState<boolean | null>(null)
  const sharing = optimistic ?? me.data?.share_listening !== false
  const current = me.data?.profile_visibility ?? 'friends'
  const [push, setPush] = useState<PushState | null>(null)

  useEffect(() => {
    let alive = true
    void pushState().then((state) => {
      if (alive) setPush(state)
    })
    return () => {
      alive = false
    }
  }, [])

  return (
    <section
      aria-labelledby="privacy-title"
      className="glass space-y-5 rounded-[var(--radius-card)] p-5 md:p-6"
    >
      <h2 id="privacy-title" className="text-lg font-semibold">
        {t('Confidentialité et notifications', 'Privacy and notifications')}
      </h2>
      <fieldset>
        <legend className="text-sm text-[var(--color-fg-muted)]">
          {t(
            'Qui voit tes artistes préférés sur ton profil (chaque playlist a son propre réglage)',
            'Who sees your favorite artists on your profile (each playlist has its own setting)',
          )}
        </legend>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          {(['public', 'friends', 'private'] as const).map((value: Visibility) => (
            <label
              key={value}
              className={`flex cursor-pointer flex-col gap-1 rounded-2xl border p-3 transition-colors ${
                current === value
                  ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10'
                  : 'border-[var(--color-line)] hover:bg-white/5'
              }`}
            >
              <span className="flex items-center gap-2 font-medium">
                <input
                  type="radio"
                  name="profile-visibility"
                  value={value}
                  checked={current === value}
                  onChange={() => {
                    visibility.mutate(value, {
                      onError: (e) => {
                        toast.error(e.message)
                      },
                    })
                  }}
                  className="sr-only"
                />
                <VisibilityIcon value={value} className="size-4" />
                {value === 'private' ? t('Moi seul', 'Only me') : VISIBILITY_LABEL[value]}
              </span>
              <span className="text-xs text-[var(--color-fg-muted)]">
                {value === 'private' ? t('Personne d’autre', 'Nobody else') : VISIBILITY_HINT[value]}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex items-start gap-3 border-t border-white/8 pt-5 text-sm">
        <input
          type="checkbox"
          checked={sharing}
          disabled={!me.data}
          onChange={(e) => {
            setOptimistic(e.target.checked)
            shareListening.mutate(e.target.checked, {
              onSettled: () => {
                setOptimistic(null)
              },
              onSuccess: (user) => {
                toast.info(
                  user.share_listening
                    ? t('Tes amis voient ce que tu écoutes', 'Your friends see what you listen to')
                    : t('Ton écoute n’est plus partagée', 'Your listening is no longer shared'),
                )
              },
              onError: (error) => {
                toast.error(error.message)
              },
            })
          }}
          className="mt-0.5 size-5 shrink-0 accent-[var(--color-accent)]"
        />
        <span>
          <span className="font-medium">
            {t('Montrer à mes amis ce que j’écoute', 'Show my friends what I’m listening to')}
          </span>
          <span className="block text-[var(--color-fg-muted)]">
            {t(
              'Le morceau en cours (et le dernier écouté) apparaît dans leur liste d’amis, sur ton profil et sur leur accueil. Seuls tes amis le voient. Décoché : plus rien n’est partagé, tout de suite.',
              'The current track (and the last one you played) shows up in their friends list, on your profile and on their home page. Only your friends see it. Unchecked: nothing is shared any more, right away.',
            )}
          </span>
        </span>
      </label>

      <div className="flex flex-col gap-3 border-t border-white/8 pt-5 sm:flex-row sm:items-center">
        <p className="flex-1 text-sm text-[var(--color-fg-muted)]">
          <span className="block font-medium text-[var(--color-fg)]">
            {t('Notifications', 'Notifications')}
          </span>
          {push ? pushText(push) : '…'}
        </p>
        {push === 'off' && (
          <PrimaryButton
            onClick={() => {
              enablePush()
                .then((state) => {
                  setPush(state)
                  if (state === 'on') toast.success(t('Notifications activées', 'Notifications on'))
                })
                .catch((e: unknown) => {
                  toast.error(e instanceof Error ? e.message : String(e))
                })
            }}
          >
            <Bell aria-hidden="true" className="size-4" />
            {t('Activer', 'Turn on')}
          </PrimaryButton>
        )}
        {push === 'on' && (
          <GhostButton
            onClick={() => {
              void disablePush().then(setPush)
            }}
          >
            <BellOff aria-hidden="true" className="size-4" />
            {t('Désactiver', 'Turn off')}
          </GhostButton>
        )}
      </div>
    </section>
  )
}
