import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'

import { NotFoundPage } from '@/app/pages'
import {
  AlbumPage,
  ArtistPage,
  DownloadsPage,
  FavoritesPage,
  FriendsPage,
  ImportPage,
  LibraryPage,
  MixPage,
  PlaylistPage,
  ProfilePage,
  RemoteAlbumPage,
  SearchPage,
  SettingsPage,
  TransitionsPage,
  TvPage,
  WrappedPage,
} from '@/app/lazyPages'
import { Shell } from '@/app/Shell'
import { InvitePage } from '@/features/auth/InvitePage'
import { LoginPage } from '@/features/auth/LoginPage'
import { HomePage } from '@/features/home/HomePage'
import { ApiError } from '@/lib/api'

import { registerServiceWorker } from '@/app/registerSW'
import { installErrorReporting } from '@/lib/clientLog'
import { syncLanguage } from '@/lib/i18n'
import { watchVirtualKeyboard } from '@/lib/keyboard'

import './styles.css'

installErrorReporting()
registerServiceWorker()
watchVirtualKeyboard()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // Pas de réessai sur une erreur client (401, 404…) : seulement sur réseau / 5xx.
      retry: (count, error) =>
        !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
})

const root = document.getElementById('root')
if (!root) throw new Error('#root introuvable')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Suspense fallback={<div className="ambient min-h-dvh" aria-busy="true" />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/invite" element={<InvitePage />} />
            <Route path="/tv" element={<TvPage />} />
            <Route element={<Shell />}>
              <Route index element={<HomePage />} />
              <Route path="search" element={<SearchPage />} />
              <Route path="downloads" element={<DownloadsPage />} />
              <Route path="import" element={<ImportPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="friends" element={<FriendsPage />} />
              <Route path="u/:username" element={<ProfilePage />} />
              <Route path="album/:browseId" element={<RemoteAlbumPage />} />
              <Route path="mix/:id" element={<MixPage />} />
              <Route path="retro" element={<WrappedPage />} />
              <Route path="retro/:year" element={<WrappedPage />} />
              <Route path="library" element={<Navigate to="/library/tracks" replace />} />
              <Route path="library/artist/:name" element={<ArtistPage />} />
              <Route path="library/album/:name" element={<AlbumPage />} />
              <Route path="library/:tab" element={<LibraryPage />} />
              <Route path="playlists/favoris" element={<FavoritesPage />} />
              <Route path="playlists/:id" element={<PlaylistPage />} />
              <Route path="debug/transitions" element={<TransitionsPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)

void syncLanguage()
