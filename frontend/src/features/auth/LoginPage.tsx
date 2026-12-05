import { useState, type SubmitEvent } from 'react'
import { Navigate } from 'react-router'

import { Logo, Wordmark } from '@/ui/Logo'

import { useLogin, useMe } from './auth'
import { t } from '@/lib/i18n'

export function LoginPage() {
  const me = useMe()
  const login = useLogin()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')

  if (me.data) return <Navigate to="/" replace />

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    login.mutate({ username, password })
  }

  return (
    <main className="ambient grid min-h-dvh place-items-center px-5 py-10">
      <form
        onSubmit={onSubmit}
        className="glass page-in w-full max-w-sm rounded-[var(--radius-card)] p-8"
        aria-labelledby="login-title"
      >
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo className="cover-in size-20 drop-shadow-[0_10px_30px_oklch(0.581_0.237_334.7/0.45)]" />
          <h1 id="login-title" className="mt-4 text-5xl">
            <Wordmark />
          </h1>
          <p className="mt-2 text-sm text-[var(--color-fg-muted)]">
            {t('Ta musique, mixée comme un DJ.', 'Your music, mixed like a DJ.')}
          </p>
        </div>

        <label className="mb-4 block">
          <span className="mb-1.5 block text-sm text-[var(--color-fg-muted)]">
            {t('Identifiant', 'Username')}
          </span>
          <input
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={username}
            onChange={(e) => {
              setUsername(e.target.value)
            }}
            className="h-12 w-full rounded-2xl border border-[var(--color-line)] bg-black/25 px-4 outline-none focus-visible:border-[var(--color-pink-300)]"
          />
        </label>

        <label className="mb-6 block">
          <span className="mb-1.5 block text-sm text-[var(--color-fg-muted)]">
            {t('Mot de passe', 'Password')}
          </span>
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
            }}
            className="h-12 w-full rounded-2xl border border-[var(--color-line)] bg-black/25 px-4 outline-none focus-visible:border-[var(--color-pink-300)]"
          />
        </label>

        {login.error && (
          <p role="alert" className="mb-4 text-sm text-[var(--color-danger)]">
            {login.error.message}
          </p>
        )}

        <button
          type="submit"
          disabled={login.isPending}
          className="h-12 w-full rounded-[var(--radius-pill)] bg-[var(--color-accent)] font-medium text-[var(--color-accent-fg)] transition-[filter,transform] duration-200 hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
        >
          {login.isPending ? t('Connexion…', 'Signing in…') : t('Se connecter', 'Sign in')}
        </button>
      </form>
    </main>
  )
}
