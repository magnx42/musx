import { House, Library, Search } from 'lucide-react'
import type { ComponentType } from 'react'

import { useDownloads } from '@/lib/queries'
import { t } from '@/lib/i18n'

export interface NavItem {
  to: string
  label: string
  icon: ComponentType<{ className?: string }>
  match?: (path: string) => boolean
}

export const MAIN_NAV: NavItem[] = [
  { to: '/', label: t('Accueil', 'Home'), icon: House, match: (p) => p === '/' },
  { to: '/search', label: t('Rechercher', 'Search'), icon: Search },
  {
    to: '/library/tracks',
    label: t('Bibliothèque', 'Library'),
    icon: Library,
    match: (p) => p.startsWith('/library'),
  },
]

export function isNavActive(item: NavItem, path: string): boolean {
  return item.match ? item.match(path) : path.startsWith(item.to)
}

export function useActiveDownloads(): number {
  const downloads = useDownloads()
  return (downloads.data ?? []).filter((j) => ['queued', 'downloading', 'processing'].includes(j.status))
    .length
}
