import { CircleUser, Disc3, Download, FileUp, FlaskConical, LogOut, Settings, Users } from 'lucide-react'
import { useEffect, useRef, useState, type ComponentType } from 'react'
import { Link } from 'react-router'

import { useLogout, useMe } from '@/features/auth/auth'
import { useFriends } from '@/lib/queries'
import { Avatar } from '@/ui/Avatar'
import { useActiveDownloads } from './nav'
import { t } from '@/lib/i18n'

interface MenuLink {
  to: string
  label: string
  icon: ComponentType<{ className?: string }>
  badge?: number
}

/**
 * Menu de compte : ce qui n'est pas de la navigation quotidienne (ajouts, import, réglages,
 * banc d'essai, déconnexion). Fermeture au clic extérieur et à Échap ; focus rendu au bouton.
 */
export function AccountMenu({ placement }: { placement: 'up' | 'down' }) {
  const me = useMe()
  const logout = useLogout()
  const active = useActiveDownloads()
  const pendingFriends = useFriends().data?.incoming.length ?? 0
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const name = me.data?.username ?? ''
  const links: MenuLink[] = [
    { to: `/u/${name}`, label: t('Mon profil', 'My profile'), icon: CircleUser },
    { to: '/friends', label: t('Amis', 'Friends'), icon: Users, badge: pendingFriends },
    { to: '/retro', label: t('Ma rétro de l’année', 'My year rewind'), icon: Disc3 },
    { to: '/downloads', label: t('Ajouts', 'Downloads'), icon: Download, badge: active },
    { to: '/import', label: t('Importer une liste', 'Import a list'), icon: FileUp },
    { to: '/settings', label: t('Réglages', 'Settings'), icon: Settings },
    { to: '/debug/transitions', label: t('Banc d’essai automix', 'Automix test bench'), icon: FlaskConical },
  ]

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t(`Compte ${name}`, `Account ${name}`)}
        onClick={() => {
          setOpen((o) => !o)
        }}
        className={`press flex items-center gap-3 rounded-[var(--radius-pill)] ${
          placement === 'up' ? 'h-12 w-full px-1.5 hover:bg-white/6' : 'size-11 justify-center'
        }`}
      >
        <span className="relative shrink-0">
          <Avatar person={me.data} />
          {active > 0 && (
            <span className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--color-pink-300)] px-1 font-mono text-[10px] text-[var(--color-night-950)]">
              {active}
            </span>
          )}
        </span>
        {placement === 'up' && <span className="truncate text-sm">{name}</span>}
      </button>

      {open && (
        <div
          role="menu"
          className={`glass-menu page-in absolute z-40 w-64 rounded-3xl p-2 ${
            placement === 'up' ? 'bottom-full left-0 mb-2' : 'top-full right-0 mt-2'
          }`}
        >
          {links.map((link) => {
            const Icon = link.icon
            return (
              <Link
                key={link.to}
                to={link.to}
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                }}
                className="flex h-11 items-center gap-3 rounded-2xl px-3 text-sm hover:bg-white/8"
              >
                <Icon aria-hidden="true" className="size-4 text-[var(--color-fg-muted)]" />
                {link.label}
                {link.badge ? (
                  <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-accent)] px-1.5 font-mono text-[11px] text-white">
                    {link.badge}
                  </span>
                ) : null}
              </Link>
            )
          })}
          <div className="my-1 h-px bg-white/8" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              logout.mutate()
            }}
            className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-sm text-[var(--color-fg-muted)] hover:bg-white/8 hover:text-[var(--color-fg)]"
          >
            <LogOut aria-hidden="true" className="size-4" />
            {t('Déconnexion', 'Sign out')}
          </button>
        </div>
      )}
    </div>
  )
}
