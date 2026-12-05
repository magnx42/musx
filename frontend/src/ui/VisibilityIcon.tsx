import { Globe, Lock, Users } from 'lucide-react'

import type { Visibility } from '@/lib/types'

export function VisibilityIcon({ value, className = 'size-3.5' }: { value: Visibility; className?: string }) {
  const Icon = value === 'public' ? Globe : value === 'friends' ? Users : Lock
  return <Icon aria-hidden="true" className={className} />
}
