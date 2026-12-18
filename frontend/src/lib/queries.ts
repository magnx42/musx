import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api, request } from './api'
import type {
  ArtistMatch,
  Album,
  AlbumPage,
  Artist,
  ArtistPage,
  FriendActivity,
  Friends,
  Job,
  Mix,
  Person,
  PlaylistDetail,
  PlaylistSummary,
  Profile,
  Recommendation,
  SearchResult,
  SourceKind,
  Track,
  TrackPage,
  TrackPatch,
  Visibility,
  Wrapped,
} from './types'

export const keys = {
  search: (q: string) => ['search', q] as const,
  searchArtist: (q: string) => ['search-artist', q] as const,
  downloads: ['downloads'] as const,
  tracks: (params: TrackQuery) => ['tracks', params] as const,
  tracksAll: ['tracks'] as const,
  artists: ['artists'] as const,
  albums: ['albums'] as const,
  playlists: ['playlists'] as const,
  playlist: (id: number) => ['playlists', id] as const,
}

export interface TrackQuery {
  view?: 'all' | 'favorites' | 'recent' | 'most_played'
  sort?: 'added' | 'title' | 'artist' | 'album' | 'played' | 'plays'
  q?: string
  artist?: string
  album?: string
  limit?: number
}

function qs(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') search.set(k, String(v))
  }
  const s = search.toString()
  return s ? `?${s}` : ''
}

// --- Recherche & téléchargements ------------------------------------------------------

export function useSearch(q: string) {
  return useQuery({
    queryKey: keys.search(q),
    queryFn: () => api.get<SearchResult[]>(`/api/search${qs({ q })}`),
    enabled: q.trim().length > 0,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  })
}

/** L'artiste recherché (« Nekfeu »), en parallèle des morceaux ; null pour un titre. */
export function useSearchArtist(q: string) {
  return useQuery({
    queryKey: keys.searchArtist(q),
    queryFn: () => api.get<ArtistMatch | null>(`/api/search/artist${qs({ q })}`),
    enabled: q.trim().length > 0,
    staleTime: 5 * 60_000,
  })
}

export function useDownloads() {
  return useQuery({
    queryKey: keys.downloads,
    queryFn: () => api.get<Job[]>('/api/downloads'),
    // Les téléchargements d'avance de la radio tournent en fond (aussi ceux reçus en temps réel).
    select: (jobs) => jobs.filter((j) => !j.radio),
    // Filet de sécurité si un événement temps réel s'est perdu : on revérifie tant qu'un
    // téléchargement est en cours, jamais sinon.
    refetchInterval: (query) =>
      query.state.data?.some((j) => ['queued', 'downloading', 'processing'].includes(j.status))
        ? 5000
        : false,
  })
}

export interface DownloadInput {
  youtube_id: string
  hint: {
    title?: string
    artists?: string[]
    album?: string | null
    duration_s?: number | null
    thumbnail?: string | null
    kind?: SourceKind
  }
  playlist_id?: number
}

function upsertJob(client: ReturnType<typeof useQueryClient>, job: Job) {
  client.setQueryData<Job[]>(keys.downloads, (old) => {
    const list = old ?? []
    const index = list.findIndex((j) => j.id === job.id)
    if (index === -1) return [job, ...list]
    const copy = [...list]
    copy[index] = job
    return copy
  })
}

export function useDownload() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: DownloadInput) => api.post<Job>('/api/downloads', input),
    onSuccess: (job) => {
      upsertJob(client, job)
      void client.invalidateQueries({ queryKey: ['search'] })
    },
  })
}

export function useRetryDownload() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.post<Job>(`/api/downloads/${id}/retry`),
    onSuccess: (job) => {
      upsertJob(client, job)
    },
  })
}

export function useClearFinished() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => request<undefined>('/api/downloads/finished', { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.downloads }),
  })
}

export { upsertJob }

export function useImportText() {
  return useMutation({
    mutationFn: (input: { text: string; playlist_name?: string }) =>
      api.post<{ accepted: number; playlist_id: number | null }>('/api/imports/text', input),
  })
}

export function useImportPlaylist() {
  return useMutation({
    mutationFn: (input: { url: string; create_playlist: boolean }) =>
      api.post<{ accepted: number }>('/api/imports/playlist', input),
  })
}

// --- Bibliothèque -------------------------------------------------------------------------

export function useTracks(params: TrackQuery) {
  return useQuery({
    queryKey: keys.tracks(params),
    queryFn: () =>
      api.get<TrackPage>(
        `/api/tracks${qs({
          view: params.view,
          sort: params.sort,
          q: params.q,
          artist: params.artist,
          album: params.album,
          limit: params.limit,
        })}`,
      ),
    placeholderData: keepPreviousData,
  })
}

export function useArtists() {
  return useQuery({ queryKey: keys.artists, queryFn: () => api.get<Artist[]>('/api/artists') })
}

export function useAlbums() {
  return useQuery({ queryKey: keys.albums, queryFn: () => api.get<Album[]>('/api/albums') })
}

function invalidateLibrary(client: ReturnType<typeof useQueryClient>) {
  for (const key of [keys.tracksAll, keys.artists, keys.albums, keys.playlists]) {
    void client.invalidateQueries({ queryKey: key })
  }
}

export function useSetFavorite() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, favorite }: { id: number; favorite: boolean }) =>
      request<Track>(`/api/tracks/${id}/favorite`, { method: 'PUT', body: JSON.stringify({ favorite }) }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.tracksAll }),
  })
}

export function useUpdateTrack() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: TrackPatch }) =>
      request<Track>(`/api/tracks/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: () => {
      invalidateLibrary(client)
    },
  })
}

export function useReplaceCover() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, file }: { id: number; file: File }) => {
      const form = new FormData()
      form.append('file', file)
      return request<Track>(`/api/tracks/${id}/cover`, { method: 'PUT', body: form })
    },
    onSuccess: () => {
      invalidateLibrary(client)
    },
  })
}

export function useDeleteTrack() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => request<undefined>(`/api/tracks/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      invalidateLibrary(client)
      void client.invalidateQueries({ queryKey: ['search'] })
    },
  })
}

// --- Playlists ------------------------------------------------------------------------------

export function usePlaylists() {
  return useQuery({
    queryKey: keys.playlists,
    queryFn: () => api.get<PlaylistSummary[]>('/api/playlists'),
  })
}

export function usePlaylist(id: number) {
  return useQuery({
    queryKey: keys.playlist(id),
    queryFn: () => api.get<PlaylistDetail>(`/api/playlists/${id}`),
  })
}

function setPlaylist(client: ReturnType<typeof useQueryClient>, detail: PlaylistDetail) {
  client.setQueryData(keys.playlist(detail.id), detail)
  void client.invalidateQueries({ queryKey: keys.playlists, exact: true })
}

export function useCreatePlaylist() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => api.post<PlaylistDetail>('/api/playlists', { name }),
    onSuccess: (detail) => {
      setPlaylist(client, detail)
    },
  })
}

export function useUpdatePlaylist() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      ...patch
    }: {
      id: number
      name?: string
      offline?: boolean
      visibility?: Visibility
    }) => request<PlaylistDetail>(`/api/playlists/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: (detail) => {
      setPlaylist(client, detail)
    },
  })
}

export function useDeletePlaylist() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => request<undefined>(`/api/playlists/${id}`, { method: 'DELETE' }),
    onSuccess: (_, id) => {
      client.removeQueries({ queryKey: keys.playlist(id) })
      void client.invalidateQueries({ queryKey: keys.playlists })
      // « Mix <année> » supprimée : la rétro propose à nouveau de la créer.
      void client.invalidateQueries({ queryKey: ['wrapped'] })
    },
  })
}

export function usePlaylistImage() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, file }: { id: number; file: File | null }) => {
      const path = `/api/playlists/${String(id)}/image`
      if (!file) return request<PlaylistDetail>(path, { method: 'DELETE' })
      const body = new FormData()
      body.append('file', file)
      return request<PlaylistDetail>(path, { method: 'PUT', body })
    },
    onSuccess: (detail) => {
      setPlaylist(client, detail)
    },
  })
}

export function useFriends() {
  return useQuery({
    queryKey: ['friends'],
    queryFn: () => api.get<Friends>('/api/friends'),
    staleTime: 30_000,
  })
}

function friendsMutation<T>(fn: (arg: T) => Promise<Friends>) {
  return () => {
    const client = useQueryClient()
    return useMutation({
      mutationFn: fn,
      onSuccess: (friends) => {
        client.setQueryData(['friends'], friends)
        void client.invalidateQueries({ queryKey: ['profile'] })
      },
    })
  }
}

export const useSendFriendRequest = friendsMutation((username: string) =>
  api.post<Friends>('/api/friends/requests', { username }),
)
export const useAcceptFriend = friendsMutation((requestId: number) =>
  api.post<Friends>(`/api/friends/requests/${String(requestId)}/accept`),
)
/** Retirer un ami, refuser une demande reçue, annuler une demande envoyée. */
export const useRemoveFriend = friendsMutation((userId: number) =>
  request<Friends>(`/api/friends/${String(userId)}`, { method: 'DELETE' }),
)

export function useMixes() {
  return useQuery({
    queryKey: ['mixes'],
    queryFn: () => api.get<Mix[]>('/api/mixes'),
    staleTime: 10 * 60_000,
  })
}

/** Bilan de l'année (D-063). */
export function useWrapped(year: number) {
  return useQuery({
    queryKey: ['wrapped', year],
    queryFn: () => api.get<Wrapped>(`/api/wrapped${qs({ year })}`),
    staleTime: 5 * 60_000,
  })
}

/** « Mix <année> » (D-066) : créée seulement quand on appuie sur le bouton de la rétro. */
export function useCreateWrappedPlaylist() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (year: number) =>
      api.post<{ id: number; name: string; track_count: number; created: boolean }>('/api/wrapped/playlist', {
        year,
      }),
    onSuccess: (playlist, year) => {
      client.setQueryData<Wrapped>(['wrapped', year], (w) => w && { ...w, playlist_id: playlist.id })
      void client.invalidateQueries({ queryKey: keys.playlists })
      // Ses morceaux entrent dans la bibliothèque.
      void client.invalidateQueries({ queryKey: keys.tracksAll })
    },
  })
}

export function useAlbumPage(browseId: string) {
  return useQuery({
    queryKey: ['album-page', browseId],
    queryFn: () => api.get<AlbumPage>(`/api/albums/${encodeURIComponent(browseId)}`),
    staleTime: 10 * 60_000,
  })
}

export function useArtistPage(name: string) {
  return useQuery({
    queryKey: ['artist-page', name],
    queryFn: () => api.get<ArtistPage>(`/api/artists/${encodeURIComponent(name)}/page`),
    staleTime: 5 * 60_000,
  })
}

/** Ce que les amis écoutent (D-064) : poussé par le flux temps réel, relu toutes les 30 s
 *  en secours (et pour faire disparaître une écoute arrêtée sans prévenir). */
export function useFriendsListening() {
  return useQuery({
    queryKey: ['listening'],
    queryFn: () => api.get<FriendActivity[]>('/api/friends/listening'),
    staleTime: 15_000,
    refetchInterval: 30_000,
  })
}

export function useProfile(username: string) {
  return useQuery({
    queryKey: ['profile', username],
    queryFn: () => api.get<Profile>(`/api/users/${encodeURIComponent(username)}/profile`),
  })
}

/** Les autres comptes du serveur (trouver des amis). */
export function usePeople() {
  return useQuery({
    queryKey: ['people'],
    queryFn: () => api.get<Person[]>('/api/people'),
    staleTime: 5 * 60_000,
  })
}

export function useInvite() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, username }: { id: number; username: string }) =>
      api.post<PlaylistDetail>(`/api/playlists/${String(id)}/members`, { username }),
    onSuccess: (detail) => {
      setPlaylist(client, detail)
    },
  })
}

/** Le créateur retire un invité, ou un invité quitte la playlist (userId = soi). */
export function useRemoveMember() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, userId }: { id: number; userId: number; leaving: boolean }) =>
      request<undefined>(`/api/playlists/${String(id)}/members/${String(userId)}`, {
        method: 'DELETE',
      }),
    onSuccess: (_, { id, leaving }) => {
      if (leaving) client.removeQueries({ queryKey: keys.playlist(id) })
      else void client.invalidateQueries({ queryKey: keys.playlist(id) })
      void client.invalidateQueries({ queryKey: keys.playlists, exact: true })
    },
  })
}

export function useAddToPlaylist() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ playlistId, trackIds }: { playlistId: number; trackIds: number[] }) =>
      api.post<PlaylistDetail>(`/api/playlists/${playlistId}/items`, { track_ids: trackIds }),
    onSuccess: (detail) => {
      setPlaylist(client, detail)
    },
  })
}

export function useMovePlaylistItem() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ playlistId, itemId, toIndex }: { playlistId: number; itemId: number; toIndex: number }) =>
      request<PlaylistDetail>(`/api/playlists/${playlistId}/items/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ to_index: toIndex }),
      }),
    // Réordonnancement optimiste : la liste bouge immédiatement sous le doigt.
    onMutate: async ({ playlistId, itemId, toIndex }) => {
      await client.cancelQueries({ queryKey: keys.playlist(playlistId) })
      const previous = client.getQueryData<PlaylistDetail>(keys.playlist(playlistId))
      if (previous) {
        const items = previous.items.filter((i) => i.item_id !== itemId)
        const moved = previous.items.find((i) => i.item_id === itemId)
        if (moved) items.splice(toIndex, 0, moved)
        client.setQueryData(keys.playlist(playlistId), { ...previous, items })
      }
      return { previous }
    },
    onError: (_error, { playlistId }, context) => {
      if (context?.previous) client.setQueryData(keys.playlist(playlistId), context.previous)
    },
    onSuccess: (detail) => {
      setPlaylist(client, detail)
    },
  })
}

export function useRemovePlaylistItem() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ playlistId, itemId }: { playlistId: number; itemId: number }) =>
      request<PlaylistDetail>(`/api/playlists/${playlistId}/items/${itemId}`, { method: 'DELETE' }),
    onSuccess: (detail) => {
      setPlaylist(client, detail)
    },
  })
}

// --- Recommandations (accueil) ------------------------------------------------------------

export function useRecommendations() {
  return useQuery({
    queryKey: ['recommendations'],
    queryFn: () => api.get<Recommendation[]>('/api/recommendations?limit=24'),
    staleTime: 5 * 60_000, // le serveur les garde 30 min (sauf liste vide) : pas à chaque visite
  })
}
