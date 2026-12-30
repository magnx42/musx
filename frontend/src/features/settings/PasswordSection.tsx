import { useState } from 'react'

import { useChangePassword, useMe } from '@/features/auth/auth'
import { toast } from '@/stores/toasts'
import { PrimaryButton, inputClass } from '@/ui/primitives'
import { PasswordField } from '@/ui/PasswordField'
import { t } from '@/lib/i18n'

const MIN_LENGTH = 12

/** Changer de mot de passe : l'actuel est exigé, les autres appareils sont déconnectés. */
export function PasswordSection() {
  const me = useMe()
  const change = useChangePassword()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const mismatch = confirm.length > 0 && next !== confirm
  const ready = current.length > 0 && next.length >= MIN_LENGTH && next === confirm

  return (
    <section aria-labelledby="password-title" className="glass rounded-[var(--radius-card)] p-5 md:p-6">
      <h2 id="password-title" className="text-lg font-semibold">
        {t('Mot de passe', 'Password')}
      </h2>
      <form
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (!ready) return
          change.mutate(
            { current_password: current, new_password: next },
            {
              onSuccess: () => {
                setCurrent('')
                setNext('')
                setConfirm('')
                toast.success(
                  t(
                    'Mot de passe changé. Tes autres appareils sont déconnectés.',
                    'Password changed. Your other devices have been signed out.',
                  ),
                )
              },
              onError: (err) => {
                toast.error(err.message)
              },
            },
          )
        }}
      >
        {/* Pour les gestionnaires de mots de passe : le compte concerné. */}
        <input
          type="text"
          name="username"
          autoComplete="username"
          value={me.data?.username ?? ''}
          hidden
          readOnly
        />
        <PasswordField
          label={t('Mot de passe actuel', 'Current password')}
          autoComplete="current-password"
          value={current}
          onChange={setCurrent}
          inputClassName={`${inputClass} w-full`}
        />
        <PasswordField
          label={t('Nouveau mot de passe', 'New password')}
          autoComplete="new-password"
          minLength={MIN_LENGTH}
          value={next}
          onChange={setNext}
          inputClassName={`${inputClass} w-full`}
        />
        <PasswordField
          label={t('Confirmer le nouveau', 'Confirm new password')}
          autoComplete="new-password"
          value={confirm}
          invalid={mismatch}
          onChange={setConfirm}
          inputClassName={`${inputClass} w-full`}
        />
        <p className="text-xs text-[var(--color-fg-muted)]" aria-live="polite">
          {mismatch
            ? t('Les deux mots de passe ne correspondent pas.', 'The two passwords don’t match.')
            : t(
                `${String(MIN_LENGTH)} caractères minimum. Tes autres appareils seront déconnectés.`,
                `${String(MIN_LENGTH)} characters minimum. Your other devices will be signed out.`,
              )}
        </p>
        <PrimaryButton type="submit" disabled={!ready || change.isPending}>
          {change.isPending ? t('Changement…', 'Changing…') : t('Changer le mot de passe', 'Change password')}
        </PrimaryButton>
      </form>
    </section>
  )
}
