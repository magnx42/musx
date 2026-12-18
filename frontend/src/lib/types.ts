/** Types des réponses de l'API (miroir de backend/src/musix/api). */

export type SourceKind = 'official' | 'clip' | 'live' | 'remix' | 'other'
export type JobStatus = 'queued' | 'downloading' | 'processing' | 'done' | 'duplicate' | 'error'

export interface Track {
  id: number
  youtube_id: string | null
  title: string
  artist: string
  album: string | null
  album_artist: string | null
  year: number | null
  track_number: number | null
  duration_s: number
  trim_start_s: number
  trim_end_s: number | null
  audio_url: string
  /** 480 px (grilles) ; small 160 px (listes), large 1200 px (plein écran) — AVIF. */
  cover_url: string | null
  cover_small_url?: string | null
  cover_large_url?: string | null
  /** Instrumental (karaoké, D-050), s'il a été préparé. */
  karaoke_url?: string | null
  codec: string
  bitrate_kbps: number | null
  transcoded: boolean
  /** Un des SourceKind (chaîne libre côté base). */
  source_kind: string
  bpm: number | null
  musical_key: string | null
  camelot: string | null
  gain_db: number | null
  mixable: boolean | null
  analysis_version: number | null
  favorite: boolean
  play_count: number
  last_played_at: string | null
  created_at: string
}

export interface TrackPage {
  items: Track[]
  total: number
}

/** Artiste dont le nom est exactement la recherche (carte en tête des résultats). */
export interface ArtistMatch {
  name: string
  photo_url: string | null
}

export interface SearchResult {
  youtube_id: string
  title: string
  artists: string[]
  album: string | null
  duration_s: number | null
  thumbnail: string | null
  kind: SourceKind
  flags: string[]
  score: number
  track_id: number | null
  job_status: JobStatus | null
}

export interface Job {
  id: number
  youtube_id: string
  title: string
  artist: string | null
  thumbnail: string | null
  status: JobStatus
  progress: number
  error: string | null
  attempts: number
  track_id: number | null
  created_at: string
  updated_at: string
  /** Téléchargé d'avance par la radio (en fond, hors « Ajouts »). */
  radio?: boolean
}

/** Suggestion de la radio YouTube Music (track : déjà dans la bibliothèque, prête). */
export interface Suggestion {
  youtube_id: string
  title: string
  artists: string[]
  album: string | null
  duration_s: number | null
  thumbnail: string | null
  kind: string
  track: Track | null
}

/** Recommandation de l'accueil (similaire aux écoutes des 30 derniers jours). */
export interface Recommendation extends Suggestion {
  because: string
}

/** Téléchargement radio : downloaded = jouable ; ready = téléchargé ET analysé. */
export interface RadioItem {
  youtube_id: string
  job_id: number | null
  status: string
  progress: number
  downloaded: boolean
  ready: boolean
  track: Track | null
}

export interface Artist {
  name: string
  track_count: number
  /** 480 px (grilles) ; small 160 px (listes), large 1200 px (plein écran) — AVIF. */
  cover_url: string | null
  cover_small_url?: string | null
  cover_large_url?: string | null
}

export interface Album {
  album: string
  artist: string
  year: number | null
  track_count: number
  /** 480 px (grilles) ; small 160 px (listes), large 1200 px (plein écran) — AVIF. */
  cover_url: string | null
  cover_small_url?: string | null
  cover_large_url?: string | null
}

export interface PlaylistSummary {
  id: number
  name: string
  offline: boolean
  track_count: number
  duration_s: number
  cover_urls: string[]
  /** Photo choisie (prioritaire sur la mosaïque). */
  image_small_url: string | null
  image_url: string | null
  updated_at: string
  /** Dernière lecture (null : jamais lancée). */
  last_played_at: string | null
  owner: Person
  is_owner: boolean
  /** Créateur ou invité ; sinon visiteur en lecture seule (playlist publique ou d'ami). */
  can_edit: boolean
  visibility: Visibility
  /** Au moins un invité : playlist collaborative. */
  shared: boolean
}

export interface Person {
  id: number
  username: string
  avatar_url: string | null
  avatar_small_url: string | null
  /** Seulement pour son propre compte (réglages). */
  profile_visibility?: Visibility | null
  /** Seulement pour son propre compte (réglages). */
  email?: string | null
  /** Seulement pour son propre compte : ses amis voient ce qu'il écoute (D-064). */
  share_listening?: boolean | null
}

/** Ce qu'un ami écoute en ce moment, ou en dernier (7 derniers jours), D-064. */
export interface FriendActivity {
  user: Person
  now: { track: Track; playing: boolean; position: number } | null
  last: { track: Track; played_at: string } | null
}

export type Visibility = 'public' | 'friends' | 'private'

export interface FriendRequest {
  id: number
  user: Person
}

export interface Friends {
  friends: Person[]
  incoming: FriendRequest[]
  outgoing: FriendRequest[]
}

export interface Profile {
  user: Person
  relation: 'self' | 'friend' | 'incoming' | 'outgoing' | 'none'
  request_id: number | null
  profile_visible: boolean
  top_artists: { name: string; plays: number; cover_url: string | null }[]
  playlists: {
    id: number
    name: string
    visibility: Visibility
    track_count: number
    cover_urls: string[]
    image_url: string | null
  }[]
  friend_count: number
  listening?: FriendActivity | null
}

export interface PlaylistItem {
  item_id: number
  track: Track
  added_by: string | null
}

export interface PlaylistDetail extends PlaylistSummary {
  items: PlaylistItem[]
  members: Person[]
}

export type ServerEvent =
  | { type: 'job'; job: Job }
  /** Écouter ensemble (D-037) : état partagé (typé dans audio/together.ts). */
  | { type: 'together'; session: unknown }
  | { type: 'together-invite'; session_id: string; from: Person }
  | { type: 'friend-request'; from: Person }
  | { type: 'karaoke'; track: Track }
  /** Télé (D-041) : commande pour un appareil, état renvoyé par la télé. */
  | {
      type: 'cast-command'
      device_id: string
      command:
        | 'load'
        | 'play'
        | 'pause'
        | 'toggle'
        | 'next'
        | 'previous'
        | 'seek'
        | 'play-at'
        | 'set-queue'
        | 'volume'
        | 'lyrics'
        | 'view'
        | 'stop'
      args: Record<string, unknown>
    }
  | { type: 'cast-state'; device_id: string; name: string }
  | { type: 'friend-accepted'; by: Person }
  /** Un ami a changé de morceau, mis en pause, arrêté ou coupé le partage (D-064). */
  | { type: 'listening'; user_id: number }
  | { type: 'track'; track: Track }
  /** Analyse terminée (BPM, tonalité, grille) : pas de toast ; rafraîchit le plan d'automix. */
  | { type: 'analysis'; track: Track }
  | {
      type: 'import'
      done?: number
      total?: number
      current?: string
      resolved?: number
      playlist_id?: number | null
      error?: string
    }

export interface TrackPatch {
  title?: string
  artist?: string
  album?: string | null
  album_artist?: string | null
  year?: number | null
  track_number?: number | null
}

/** Page d'artiste (D-043). */
export interface ArtistPage {
  name: string
  found: boolean
  photo_url: string | null
  photo_small_url: string | null
  description: string | null
  library: Track[]
  songs: Suggestion[]
  releases: {
    title: string
    browse_id: string | null
    year: string | null
    thumbnail: string | null
    kind: 'album' | 'single'
  }[]
}

/** Album YouTube Music (D-048). */
export interface AlbumPage {
  browse_id: string
  title: string
  kind: string
  year: string | null
  artists: string[]
  cover_url: string | null
  duration_s: number | null
  tracks: Suggestion[]
}

/** Mix généré (D-049). */
export interface Mix {
  id: string
  title: string
  subtitle: string
  kind:
    | 'weekly'
    | 'daily'
    | 'classics'
    | 'rediscover'
    | 'energy'
    | 'chill'
    | 'harmonic'
    // Playlists automatiques (D-063)
    | 'on_repeat'
    | 'year_top'
    | 'melancholy'
    | 'sunny'
    | 'night'
    | 'morning'
    | 'decade'
    | 'fresh'
    | 'unplayed'
    | 'throwback'
  cover_urls: string[]
  tracks: Suggestion[]
}

/** Bilan de l'année (D-063). */
export interface WrappedArtist {
  name: string
  plays: number
  minutes: number
  photo_url: string | null
}

export interface WrappedTempoTrack {
  track_id: number
  title: string
  artist: string
  bpm: number
}

export interface WrappedDay {
  date: string
  minutes: number
}

export interface Wrapped {
  year: number
  years: number[]
  plays: number
  minutes: number
  tracks: number
  artists: number
  new_artists: number
  since: string | null
  until: string | null
  top_artists: WrappedArtist[]
  top_tracks: { track: Track; plays: number }[]
  hours: number[]
  weekdays: number[]
  months: number[]
  days: WrappedDay[]
  top_day: WrappedDay | null
  streak: number
  bpm: number | null
  fastest: WrappedTempoTrack | null
  slowest: WrappedTempoTrack | null
  keys: { camelot: string; plays: number }[]
  minor_share: number | null
  night_share: number | null
  morning_share: number | null
  first: { track: Track; played_at: string | null } | null
  /** Playlist « Mix <année> » déjà créée depuis la rétro. */
  playlist_id: number | null
}
