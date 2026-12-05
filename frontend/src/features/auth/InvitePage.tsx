import { useState, type SubmitEvent } from 'react'
import { Link, Navigate } from 'react-router'

import { ApiError } from '@/lib/api'
import { Logo, Wordmark } from '@/ui/Logo'

import { useAcceptInvitation, useInvitation, useMe } from './auth'
import { t } from '@/lib/i18n'

const MIN_LENGTH = 12
const fieldClass =
  'h-12 w-full rounded-2xl border border-[var(--color-line)] bg-black/25 px-4 outline-none focus-visible:border-[var(--color-pink-300)]'

/**
 * Lien d'invitation (`musix invite`) : `/invite#<jeton>`. Le jeton reste dans le fragment de
 * l'adresse (jamais envoyé au serveur dans l'URL) ; l'invité choisit son pseudo et son mot de
 * passe, le compte est créé et connecté.
 */
export function InvitePage() {
  const [token] = useState(() => window.location.hash.slice(1))
  const me = useMe()
  const invitation = useInvitation(token)
  const accept = useAcceptInvitation()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const mismatch = confirm.length > 0 && password !== confirm

  if (accept.isSuccess) return <Navigate to="/" replace />

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (password !== confirm) return
    accept.mutate({ token, username, password })
  }

  const invalid = !token || (invitation.error instanceof ApiError && invitation.error.status === 404)

  return (
    <main className="ambient grid min-h-dvh place-items-center px-5 py-10">
      <div className="glass page-in w-full max-w-sm rounded-[var(--radius-card)] p-8">
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo className="cover-in size-20 drop-shadow-[0_10px_30px_oklch(0.581_0.237_334.7/0.45)]" />
          <h1 className="mt-4 text-5xl">
            <Wordmark />
          </h1>
          <p className="mt-2 text-sm text-[var(--color-fg-muted)]">
            {t('Tu es invité·e : crée ton compte.', 'You’re invited: create your account.')}
          </p>
        </div>

        {invalid ? (
          <div role="alert" className="space-y-4 text-center text-sm">
            <p>
              {t(
                'Ce lien d’invitation est invalide, expiré ou a déjà servi.',
                'This invitation link is invalid, expired or already used.',
              )}
            </p>
            <p className="text-[var(--color-fg-muted)]">
              {t('Demande une nouvelle invitation.', 'Ask for a new invitation.')}
            </p>
            {me.data ? null : (
              <Link to="/login" className="inline-block underline underline-offset-4">
                {t('J’ai déjà un compte', 'I already have an account')}
              </Link>
            )}
          </div>
        ) : invitation.isPending ? (
          <p aria-busy="true" className="text-center text-sm text-[var(--color-fg-muted)]">
            {t('Vérification du lien…', 'Checking the link…')}
          </p>
        ) : invitation.error ? (
          <p role="alert" className="text-center text-sm text-[var(--color-danger)]">
            {invitation.error.message}
          </p>
        ) : (
          <form onSubmit={onSubmit} aria-label={t('Créer mon compte', 'Create my account')}>
            <p className="mb-6 text-center text-sm text-[var(--color-fg-muted)]">
              {t(`Invitation pour ${invitation.data.email}`, `Invitation for ${invitation.data.email}`)}
            </p>
            <label className="mb-4 block">
              <span className="mb-1.5 block text-sm text-[var(--color-fg-muted)]">
                {t('Pseudo', 'Username')}
              </span>
              <input
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                minLength={3}
                maxLength={32}
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value)
                }}
                className={fieldClass}
              />
              <span className="mt-1 block text-xs text-[var(--color-fg-muted)]">
                {t(
                  '3 à 32 caractères : lettres, chiffres, « - », « _ », « . ». Il sert à te connecter.',
                  '3 to 32 characters: letters, digits, “-”, “_”, “.”. You’ll use it to sign in.',
                )}
              </span>
            </label>
            <label className="mb-4 block">
              <span className="mb-1.5 block text-sm text-[var(--color-fg-muted)]">
                {t('Mot de passe', 'Password')}
              </span>
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={MIN_LENGTH}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                }}
                className={fieldClass}
              />
            </label>
            <label className="mb-2 block">
              <span className="mb-1.5 block text-sm text-[var(--color-fg-muted)]">
                {t('Confirmer le mot de passe', 'Confirm password')}
              </span>
              <input
                name="confirm"
                type="password"
                autoComplete="new-password"
                required
                value={confirm}
                aria-invalid={mismatch}
                onChange={(e) => {
                  setConfirm(e.target.value)
                }}
                className={fieldClass}
              />
            </label>
            <p className="mb-6 text-xs text-[var(--color-fg-muted)]" aria-live="polite">
              {mismatch
                ? t('Les deux mots de passe ne correspondent pas.', 'The two passwords don’t match.')
                : t(`${String(MIN_LENGTH)} caractères minimum.`, `${String(MIN_LENGTH)} characters minimum.`)}
            </p>

            {accept.error && (
              <p role="alert" className="mb-4 text-sm text-[var(--color-danger)]">
                {accept.error.message}
              </p>
            )}

            <button
              type="submit"
              disabled={accept.isPending || mismatch}
              className="h-12 w-full rounded-[var(--radius-pill)] bg-[var(--color-accent)] font-medium text-[var(--color-accent-fg)] transition-[filter,transform] duration-200 hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
            >
              {accept.isPending ? t('Création…', 'Creating…') : t('Créer mon compte', 'Create my account')}
            </button>
          </form>
        )}
      </div>
    </main>
  )
}
