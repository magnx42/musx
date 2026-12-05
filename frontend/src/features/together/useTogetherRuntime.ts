import { useEffect } from 'react'

import { installTogether } from '@/audio/together'
import { useMe } from '@/features/auth/auth'

/** Branche l'écoute ensemble pour le compte connecté (une fois). */
export function useTogetherRuntime() {
  const user = useMe().data
  useEffect(() => {
    if (user) installTogether(user)
  }, [user])
}
