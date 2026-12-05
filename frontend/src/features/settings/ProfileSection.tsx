import { ImageMinus, ImagePlus } from 'lucide-react'
import { useRef, useState } from 'react'

import { useAvatar, useMe, useUpdateProfile } from '@/features/auth/auth'
import { toast } from '@/stores/toasts'
import { Avatar } from '@/ui/Avatar'
import { GhostButton, PrimaryButton, inputClass } from '@/ui/primitives'
import { t } from '@/lib/i18n'

/** Profil (D-036) : photo et pseudo (unique ; sert aussi à se connecter). */
export function ProfileSection() {
  const me = useMe()
  const avatar = useAvatar()
  const update = useUpdateProfile()
  const fileInput = useRef<HTMLInputElement>(null)
  const current = me.data?.username ?? ''
  const [draft, setDraft] = useState<string | null>(null)
  const username = draft ?? current
  const changed = username.trim().toLowerCase() !== current

  return (
    <section aria-labelledby="profile-title" className="glass rounded-[var(--radius-card)] p-5 md:p-6">
      <h2 id="profile-title" className="text-lg font-semibold">
        {t('Profil', 'Profile')}
      </h2>
      <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            aria-label={t('Changer la photo de profil', 'Change profile photo')}
            className="press group relative rounded-full"
          >
            <Avatar person={me.data} large className="size-24 text-3xl" />
            <span className="absolute inset-0 grid place-items-center rounded-full bg-black/45 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <ImagePlus aria-hidden="true" className="size-6" />
            </span>
          </button>
          <div className="flex flex-col gap-1">
            <GhostButton disabled={avatar.isPending} onClick={() => fileInput.current?.click()}>
              <ImagePlus aria-hidden="true" className="size-4" />
              {avatar.isPending ? t('Envoi…', 'Uploading…') : t('Changer la photo', 'Change photo')}
            </GhostButton>
            {me.data?.avatar_url && (
              <GhostButton
                disabled={avatar.isPending}
                onClick={() => {
                  avatar.mutate(null, {
                    onError: (e) => {
                      toast.error(e.message)
                    },
                  })
                }}
              >
                <ImageMinus aria-hidden="true" className="size-4" />
                {t('Retirer', 'Remove')}
              </GhostButton>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            aria-label={t('Photo de profil', 'Profile photo')}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              avatar.mutate(file, {
                onError: (err) => {
                  toast.error(err.message)
                },
              })
            }}
          />
        </div>

        <form
          className="flex min-w-0 flex-1 flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            update.mutate(username, {
              onSuccess: (user) => {
                setDraft(null)
                toast.success(t(`Pseudo changé : ${user.username}`, `Username changed: ${user.username}`))
              },
              onError: (err) => {
                toast.error(err.message)
              },
            })
          }}
        >
          <label htmlFor="profile-username" className="text-sm text-[var(--color-fg-muted)]">
            {t('Pseudo (sert aussi à te connecter)', 'Username (also used to sign in)')}
          </label>
          <div className="flex gap-2">
            <input
              id="profile-username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              minLength={3}
              maxLength={32}
              onChange={(e) => {
                setDraft(e.target.value)
              }}
              className={`${inputClass} min-w-0 flex-1`}
            />
            <PrimaryButton type="submit" disabled={!changed || update.isPending}>
              {t('Enregistrer', 'Save')}
            </PrimaryButton>
          </div>
          <p className="text-xs text-[var(--color-fg-muted)]">
            {t(
              '3 à 32 caractères : lettres, chiffres, « - », « _ », « . ». Unique sur le serveur.',
              '3 to 32 characters: letters, digits, “-”, “_”, “.”. Unique on the server.',
            )}
          </p>
        </form>
      </div>
    </section>
  )
}
