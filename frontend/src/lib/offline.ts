/**
 * Playlists hors ligne (D-046). Télécharger une playlist range dans le cache « musx-media » le
 * fichier audio de chaque morceau (tel quel, sans réencodage) et ses pochettes ; ses plans
 * d'automix et ses paroles passent par l'API et tombent dans « musx-api » (service worker).
 * Hors connexion, le service worker sert tout depuis ces caches : lecture et automix compris.
 *
 * Seulement avec le service worker (app compilée, HTTPS ou localhost) ; sans lui, rien n'est
 * servi hors ligne et l'interface le dit.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import { planUrl } from '@/audio/controller'
import { api, request } from './api'
import type { PlaylistDetail, Track, TrackPage } from './types'
import { usePlayer } from '@/stores/player'
import { t } from './i18n'

const MEDIA_CACHE = 'musx-media'
const API_CACHE = 'musx-api'

export interface OfflineProgress {
  done: number
  total: number
  failed: number
}

/** Ce qu'on peut télécharger : une playlist (son identifiant) ou les Favoris. */
export type OfflineSource = number | 'favorites'

/** Sources téléchargées sur CET appareil (chaque téléphone choisit les siennes). */
interface OfflineChoice {
  playlists: OfflineSource[]
  toggle: (source: OfflineSource, on: boolean) => void
}

export const useOfflineChoice = create<OfflineChoice>()(
  persist(
    (set) => ({
      playlists: [],
      toggle: (source, on) => {
        set((s) => ({
          playlists: on ? [...new Set([...s.playlists, source])] : s.playlists.filter((id) => id !== source),
        }))
      },
    }),
    { name: 'musix-offline' },
  ),
)

interface OfflineState {
  /** Téléchargements en cours, par playlist. */
  progress: Record<string, OfflineProgress | undefined>
  /** Morceaux disponibles hors ligne (identifiants), recalculé au démarrage et après chaque lot. */
  available: Set<number>
  online: boolean
}

export const useOffline = create<OfflineState>(() => ({
  progress: {},
  available: new Set(),
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
}))

export function offlineSupported(): boolean {
  return 'caches' in window && 'serviceWorker' in navigator && navigator.serviceWorker.controller !== null
}

function mediaUrls(track: Track): string[] {
  return [track.audio_url, track.cover_small_url, track.cover_url, track.cover_large_url].filter(
    (url): url is string => Boolean(url),
  )
}

async function cached(cache: Cache, url: string): Promise<boolean> {
  return (await cache.match(url, { ignoreSearch: true })) !== undefined
}

/** Recalcule les morceaux présents dans le cache (pour les pastilles « hors ligne »). */
export async function refreshAvailable(tracks: Track[]) {
  if (!('caches' in window)) return
  const cache = await caches.open(MEDIA_CACHE)
  const next = new Set(useOffline.getState().available)
  for (const track of tracks) {
    if (await cached(cache, track.audio_url)) next.add(track.id)
    else next.delete(track.id)
  }
  useOffline.setState({ available: next })
}

let persisting = false
async function askPersistence() {
  if (persisting) return
  persisting = true
  // Sans « stockage persistant », le navigateur peut vider le cache quand l'appareil manque de
  // place (Safari le fait aussi après des semaines sans ouvrir l'app).
  // (Absent sur de vieux navigateurs malgré les types : l'erreur est simplement ignorée.)
  await Promise.resolve()
    .then(() => navigator.storage.persist())
    .catch(() => false)
}

/** Les morceaux d'une source (playlist ou Favoris). */
async function sourceTracks(source: OfflineSource): Promise<Track[]> {
  if (source === 'favorites') {
    return (await api.get<TrackPage>('/api/tracks?view=favorites&limit=2000')).items
  }
  return (await api.get<PlaylistDetail>(`/api/playlists/${String(source)}`)).items.map((i) => i.track)
}

/** Télécharge ce qui manque pour la source (reprend là où un lot précédent s'est arrêté). */
export async function downloadPlaylist(source: OfflineSource): Promise<OfflineProgress> {
  const key = String(source)
  if (!('caches' in window))
    throw new Error(
      t('Hors ligne indisponible sur ce navigateur', 'Offline mode isn’t available in this browser'),
    )
  void askPersistence()
  const progress: OfflineProgress = { done: 0, total: 0, failed: 0 }
  const publish = () => {
    useOffline.setState((s) => ({ progress: { ...s.progress, [key]: { ...progress } } }))
  }
  // Tout de suite : l'interface ne doit pas annoncer « hors ligne » avant que ce soit vrai.
  publish()
  const finish = () => {
    useOffline.setState((s) => ({
      progress: Object.fromEntries(Object.entries(s.progress).filter(([id]) => id !== key)),
    }))
  }
  let tracks: Track[]
  try {
    tracks = await sourceTracks(source)
  } catch (error) {
    finish()
    throw error
  }
  const cache = await caches.open(MEDIA_CACHE)
  progress.total = tracks.length
  publish()
  const settings = usePlayer.getState().settings
  for (const [index, track] of tracks.entries()) {
    try {
      for (const url of mediaUrls(track)) {
        if (await cached(cache, url)) continue
        // Requête complète (pas de Range) : la réponse 200 est rangée telle quelle.
        const response = await fetch(url, { credentials: 'same-origin', redirect: 'manual' })
        if (response.status !== 200 || response.type !== 'basic')
          throw new Error(`HTTP ${String(response.status)}`)
        await cache.put(url, response)
      }
      // Plan vers le morceau suivant et paroles : l'API les met en cache (service worker).
      const next = tracks[index + 1]
      await Promise.allSettled([
        next ? request(planUrl(track, next, settings)) : Promise.resolve(),
        request(`/api/tracks/${String(track.id)}/lyrics`),
      ])
      progress.done += 1
      useOffline.setState((s) => ({ available: new Set(s.available).add(track.id) }))
    } catch {
      progress.failed += 1
    }
    publish()
  }
  // Les listes et le détail de la playlist, pour les retrouver hors connexion.
  await Promise.allSettled([request('/api/playlists'), request('/api/auth/me')])
  finish()
  if (progress.total > 0 && progress.done === 0) {
    throw new Error(
      t(
        'Téléchargement impossible (connexion ?) : réessaie plus tard',
        'Download failed (connection?): try again later',
      ),
    )
  }
  return progress
}

/** Retire du cache les morceaux de la source qui ne servent à aucune autre source hors ligne. */
export async function removePlaylist(source: OfflineSource) {
  if (!('caches' in window)) return
  const keep = new Set<string>()
  for (const other of useOfflineChoice.getState().playlists) {
    if (other === source) continue
    const tracks = await sourceTracks(other).catch(() => [])
    for (const track of tracks) for (const url of mediaUrls(track)) keep.add(url)
  }
  const tracks = await sourceTracks(source)
  const cache = await caches.open(MEDIA_CACHE)
  const available = new Set(useOffline.getState().available)
  for (const track of tracks) {
    for (const url of mediaUrls(track)) if (!keep.has(url)) await cache.delete(url)
    if (!keep.has(track.audio_url)) available.delete(track.id)
  }
  useOffline.setState({ available })
}

export interface StorageUse {
  used: number
  quota: number
  persisted: boolean
}

export async function storageUse(): Promise<StorageUse | null> {
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate()
    const persisted = await navigator.storage.persisted().catch(() => false)
    return { used: usage, quota, persisted }
  } catch {
    return null // API absente (vieux navigateur, contexte non sécurisé)
  }
}

/** Tout effacer (Réglages) et à la déconnexion (le cache de l'API contient le compte). */
export async function clearOffline() {
  if (!('caches' in window)) return
  await Promise.all([caches.delete(MEDIA_CACHE), caches.delete(API_CACHE)])
  useOffline.setState({ available: new Set(), progress: {} })
  useOfflineChoice.setState({ playlists: [] })
}

/** Au démarrage, en ligne : complète les playlists choisies (morceaux ajoutés depuis). */
export async function syncOfflinePlaylists() {
  for (const source of useOfflineChoice.getState().playlists) {
    if (useOffline.getState().progress[String(source)]) continue
    await downloadPlaylist(source).catch(() => undefined)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    useOffline.setState({ online: true })
  })
  window.addEventListener('offline', () => {
    useOffline.setState({ online: false })
  })
}
