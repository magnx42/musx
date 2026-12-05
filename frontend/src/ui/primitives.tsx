import { Music2 } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import { KIND_LABEL } from '@/lib/format'

/** Pochette avec repli dégradé (jamais d'image cassée), chargement paresseux. */
export function Cover({
  src,
  alt = '',
  className = '',
  rounded = 'rounded-xl',
  style,
  eager = false,
}: {
  src: string | null | undefined
  alt?: string
  className?: string
  rounded?: string
  style?: CSSProperties
  /** Chargement immédiat : pochette hors écran qui doit être prête (voisine du swipe). */
  eager?: boolean
}) {
  const [failed, setFailed] = useState(false)
  const show = src && !failed
  // `absolute` passé par l'appelant : ne pas le contredire par `relative`.
  const position = /\babsolute\b/.test(className) ? '' : 'relative'
  return (
    <div className={`${position} shrink-0 overflow-hidden bg-white/5 ${rounded} ${className}`} style={style}>
      {show ? (
        <img
          src={src}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            setFailed(true)
          }}
          className="size-full object-cover"
        />
      ) : (
        <div
          aria-hidden="true"
          className="grid size-full place-items-center bg-gradient-to-br from-[var(--color-violet-600)] to-[var(--color-night-800)]"
        >
          <Music2 className="size-1/3 text-white/50" />
        </div>
      )}
    </div>
  )
}

/** Mosaïque 2×2 des pochettes d'une playlist (1 pochette : pleine taille) ; une photo choisie
 * pour la playlist passe devant. */
export function Mosaic({
  urls,
  image,
  className = '',
}: {
  urls: string[]
  image?: string | null
  className?: string
}) {
  if (image) return <Cover src={image} className={className} />
  if (urls.length < 4) return <Cover src={urls[0]} className={className} />
  return (
    <div className={`grid shrink-0 grid-cols-2 overflow-hidden rounded-xl ${className}`} aria-hidden="true">
      {urls.slice(0, 4).map((url) => (
        <Cover key={url} src={url} rounded="" className="aspect-square size-full" />
      ))}
    </div>
  )
}

const KIND_STYLE: Record<string, string> = {
  official: 'bg-[var(--color-accent)]/25 text-[var(--color-pink-300)]',
  clip: 'bg-white/10 text-[var(--color-fg)]',
  remix: 'bg-[var(--color-violet-600)]/40 text-[var(--color-fg)]',
  live: 'bg-amber-400/15 text-amber-200',
  other: 'bg-white/5 text-[var(--color-fg-muted)]',
}

export function KindBadge({ kind }: { kind: string }) {
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium ${KIND_STYLE[kind] ?? KIND_STYLE.other ?? ''}`}
    >
      {KIND_LABEL[kind] ?? kind}
    </span>
  )
}

export function FlagBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex h-6 items-center rounded-full border border-amber-300/30 px-2 text-xs text-amber-200">
      {label}
    </span>
  )
}

export function IconButton({
  label,
  onClick,
  children,
  active = false,
  disabled = false,
  className = '',
}: {
  label: string
  onClick?: () => void
  children: ReactNode
  active?: boolean
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-11 shrink-0 place-items-center rounded-full transition-[background-color,color,transform] duration-150 hover:bg-white/10 active:scale-95 disabled:opacity-40 ${
        active ? 'text-[var(--color-pink-300)]' : 'text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'
      } ${className}`}
    >
      {children}
    </button>
  )
}

export function PrimaryButton({
  children,
  onClick,
  type = 'button',
  disabled = false,
  className = '',
}: {
  children: ReactNode
  onClick?: () => void
  type?: 'button' | 'submit'
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-11 items-center justify-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-accent)] px-5 text-sm font-medium text-[var(--color-accent-fg)] transition-[filter,transform] duration-150 hover:brightness-110 active:scale-[0.98] disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  )
}

export function GhostButton({
  children,
  onClick,
  type = 'button',
  disabled = false,
  className = '',
}: {
  children: ReactNode
  onClick?: () => void
  type?: 'button' | 'submit'
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-11 items-center justify-center gap-2 rounded-[var(--radius-pill)] bg-white/8 px-5 text-sm text-[var(--color-fg)] transition-[background-color,transform] duration-150 hover:bg-white/14 active:scale-[0.98] disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  )
}

export const inputClass =
  'h-12 w-full rounded-2xl border border-[var(--color-line)] bg-black/25 px-4 outline-none placeholder:text-[var(--color-fg-muted)]/70 focus-visible:border-[var(--color-pink-300)]'

/** Boîte de dialogue native (<dialog>) : focus piégé, Échap et fond gérés par le navigateur. */
/** Durée de la sortie animée (feuille qui redescend / fenêtre qui s'efface), alignée sur le CSS. */
const DIALOG_OUT_MS = 220

export function Dialog({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.classList.remove('closing')
      dialog.showModal()
      return
    }
    if (!open && dialog.open) {
      // Sortie animée : la feuille redescend, puis on ferme vraiment.
      dialog.classList.add('closing')
      const timer = window.setTimeout(() => {
        dialog.classList.remove('closing')
        dialog.close()
      }, DIALOG_OUT_MS)
      return () => {
        window.clearTimeout(timer)
      }
    }
  }, [open])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        // Échap : on passe par onClose pour profiter de la sortie animée.
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
      aria-label={title}
      className="sheet glass m-auto w-[min(32rem,calc(100vw-2rem))] rounded-[var(--radius-card)] p-0 text-[var(--color-fg)] backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      {/* Poignée (mobile) : la feuille se lit comme un panneau qu'on peut refermer. */}
      <div aria-hidden="true" className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-white/25 sm:hidden" />
      <div className="p-6 pt-4 sm:pt-6">
        {/* Focus initial sur le titre (pas sur la 1re action : pas d'anneau de focus au toucher,
            et le lecteur d'écran annonce d'abord de quoi il s'agit). */}
        <h2 tabIndex={-1} autoFocus className="display mb-5 text-2xl outline-none">
          {title}
        </h2>
        <div className="sheet-body">{children}</div>
      </div>
    </dialog>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton rounded-xl ${className}`} />
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      <div aria-hidden="true" className="mb-5 grid size-16 place-items-center rounded-3xl bg-white/5">
        <Music2 className="size-7 text-[var(--color-pink-300)]" />
      </div>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-2 max-w-sm text-sm text-[var(--color-fg-muted)]">{body}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  )
}
