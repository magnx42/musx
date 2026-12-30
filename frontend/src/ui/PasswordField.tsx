import { Eye, EyeOff } from 'lucide-react'
import { useId, useState } from 'react'

import { t } from '@/lib/i18n'

/** Champ mot de passe avec un œil pour voir ce qu'on écrit. Masqué par défaut. */
export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  inputClassName,
  className = '',
  name,
  minLength,
  invalid,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
  inputClassName: string
  className?: string
  name?: string
  minLength?: number
  invalid?: boolean
}) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye
  return (
    <div className={className}>
      {/* Le bouton reste hors du <label> : sinon son nom s'ajouterait à celui du champ. */}
      <label htmlFor={id} className="mb-1.5 block text-sm text-[var(--color-fg-muted)]">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          minLength={minLength}
          value={value}
          aria-invalid={invalid}
          onChange={(e) => {
            onChange(e.target.value)
          }}
          className={`${inputClassName} pr-12`}
        />
        <button
          type="button"
          aria-label={
            visible ? t('Masquer la saisie', 'Hide typing') : t('Afficher la saisie', 'Show typing')
          }
          // Le champ garde le focus : le clavier du téléphone ne se ferme pas.
          onMouseDown={(e) => {
            e.preventDefault()
          }}
          onClick={() => {
            setVisible(!visible)
          }}
          className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-2xl text-[var(--color-fg-muted)] transition-[color] duration-150 hover:text-[var(--color-fg)]"
        >
          <Icon aria-hidden="true" className="size-5" />
        </button>
      </div>
    </div>
  )
}
