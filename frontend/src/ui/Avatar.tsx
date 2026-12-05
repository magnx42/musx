import type { Person } from '@/lib/types'

/** Photo de profil, ou l'initiale sur le dégradé de l'app. */
export function Avatar({
  person,
  className = 'size-9',
  large = false,
}: {
  person: Pick<Person, 'username' | 'avatar_url' | 'avatar_small_url'> | null | undefined
  className?: string
  /** Grande version (480 px) : réglages, fiche. */
  large?: boolean
}) {
  const src = large ? person?.avatar_url : person?.avatar_small_url
  return (
    <span
      aria-hidden="true"
      className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-[var(--color-magenta-500)] to-[var(--color-violet-600)] font-medium uppercase ${className}`}
    >
      {src ? (
        <img src={src} alt="" decoding="async" className="size-full object-cover" />
      ) : (
        (person?.username.slice(0, 1) ?? '')
      )}
    </span>
  )
}
