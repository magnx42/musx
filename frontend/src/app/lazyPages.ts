import { lazy } from 'react'

// Pages chargées à la demande (D-051) : l'accueil s'affiche sans attendre le reste de l'app.
export const TvPage = lazy(() => import('@/features/cast/TvPage').then((m) => ({ default: m.TvPage })))
export const DownloadsPage = lazy(() =>
  import('@/features/downloads/DownloadsPage').then((m) => ({ default: m.DownloadsPage })),
)
export const ImportPage = lazy(() =>
  import('@/features/import/ImportPage').then((m) => ({ default: m.ImportPage })),
)
export const ArtistPage = lazy(() =>
  import('@/features/artists/ArtistPage').then((m) => ({ default: m.ArtistPage })),
)
export const RemoteAlbumPage = lazy(() =>
  import('@/features/catalog/RemoteAlbumPage').then((m) => ({ default: m.RemoteAlbumPage })),
)
export const MixPage = lazy(() => import('@/features/mixes/Mixes').then((m) => ({ default: m.MixPage })))
export const FavoritesPage = lazy(() =>
  import('@/features/playlists/FavoritesPage').then((m) => ({ default: m.FavoritesPage })),
)
export const PlaylistPage = lazy(() =>
  import('@/features/playlists/PlaylistPage').then((m) => ({ default: m.PlaylistPage })),
)
export const TransitionsPage = lazy(() =>
  import('@/features/debug/TransitionsPage').then((m) => ({ default: m.TransitionsPage })),
)
export const SearchPage = lazy(() =>
  import('@/features/search/SearchPage').then((m) => ({ default: m.SearchPage })),
)
export const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
)
export const FriendsPage = lazy(() =>
  import('@/features/social/FriendsPage').then((m) => ({ default: m.FriendsPage })),
)
export const ProfilePage = lazy(() =>
  import('@/features/social/ProfilePage').then((m) => ({ default: m.ProfilePage })),
)
export const LibraryPage = lazy(() =>
  import('@/features/library/LibraryPage').then((m) => ({ default: m.LibraryPage })),
)
export const AlbumPage = lazy(() =>
  import('@/features/library/LibraryPage').then((m) => ({ default: m.AlbumPage })),
)
export const WrappedPage = lazy(() =>
  import('@/features/wrapped/WrappedPage').then((m) => ({ default: m.WrappedPage })),
)
