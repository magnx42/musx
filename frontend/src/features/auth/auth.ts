import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { ApiError, api, request } from '@/lib/api'

import type { Person, Visibility } from '@/lib/types'

export type User = Person

export const ME_KEY = ['auth', 'me'] as const

export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<User | null> => {
      try {
        return await api.get<User>('/api/auth/me')
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null
        throw error
      }
    },
    staleTime: 60_000,
    retry: false,
  })
}

export function useLogin() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (credentials: { username: string; password: string }) =>
      api.post<User>('/api/auth/login', credentials),
    onSuccess: (user) => client.setQueryData(ME_KEY, user),
  })
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (body: { current_password: string; new_password: string }) =>
      api.post<undefined>('/api/auth/me/password', body),
  })
}

export interface InvitationInfo {
  email: string
  expires_at: string
}

export function useInvitation(token: string) {
  return useQuery({
    queryKey: ['invitation', token],
    queryFn: () => api.post<InvitationInfo>('/api/invitations/check', { token }),
    enabled: token.length > 0,
    retry: false,
    staleTime: Infinity,
  })
}

export function useAcceptInvitation() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { token: string; username: string; password: string }) =>
      api.post<User>('/api/invitations/accept', body),
    onSuccess: (user) => client.setQueryData(ME_KEY, user),
  })
}

export function useUpdateProfile() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (username: string) =>
      request<User>('/api/auth/me', { method: 'PATCH', body: JSON.stringify({ username }) }),
    onSuccess: (user) => {
      client.setQueryData(ME_KEY, user)
      // Le pseudo apparaît dans les playlists partagées (créateur, « ajouté par »).
      void client.invalidateQueries({ queryKey: ['playlists'] })
    },
  })
}

export function useProfileVisibility() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (profile_visibility: Visibility) =>
      request<User>('/api/auth/me', { method: 'PATCH', body: JSON.stringify({ profile_visibility }) }),
    onSuccess: (user) => {
      client.setQueryData(ME_KEY, user)
    },
  })
}

/** Partage de l'écoute en cours avec les amis (D-064). */
export function useShareListening() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (share_listening: boolean) =>
      request<User>('/api/auth/me', { method: 'PATCH', body: JSON.stringify({ share_listening }) }),
    onSuccess: (user) => {
      client.setQueryData(ME_KEY, user)
    },
  })
}

export function useAvatar() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (file: File | null) => {
      if (!file) return request<User>('/api/auth/me/avatar', { method: 'DELETE' })
      const body = new FormData()
      body.append('file', file)
      return request<User>('/api/auth/me/avatar', { method: 'PUT', body })
    },
    onSuccess: (user) => {
      client.setQueryData(ME_KEY, user)
    },
  })
}

export function useLogout() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<undefined>('/api/auth/logout'),
    onSuccess: () => {
      client.setQueryData(ME_KEY, null)
      // Les réponses de l'API gardées pour le hors ligne contiennent le compte : effacées.
      if ('caches' in window) void caches.delete('musx-api')
    },
  })
}
