import { useState } from 'react'
import { useNavigate } from 'react-router'

import { t } from '@/lib/i18n'
import { useImportPlaylist, useImportText } from '@/lib/queries'
import { toast } from '@/stores/toasts'
import { PrimaryButton, inputClass } from '@/ui/primitives'

export function ImportPage() {
  const navigate = useNavigate()
  const importText = useImportText()
  const importPlaylist = useImportPlaylist()
  const [text, setText] = useState('')
  const [playlistName, setPlaylistName] = useState('')
  const [url, setUrl] = useState('')
  const [createPlaylist, setCreatePlaylist] = useState(true)

  const lineCount = text.split('\n').filter((l) => l.trim()).length

  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">{t('Importer', 'Import')}</h1>
        <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
          {t(
            'Les morceaux partent dans la file de téléchargement, les doublons sont ignorés.',
            'Tracks go to the download queue; duplicates are skipped.',
          )}
        </p>
      </header>

      <form
        className="glass space-y-4 rounded-[var(--radius-card)] p-5 md:p-6"
        onSubmit={(e) => {
          e.preventDefault()
          importText.mutate(
            { text, ...(playlistName.trim() ? { playlist_name: playlistName.trim() } : {}) },
            {
              onSuccess: (res) => {
                toast.info(
                  t(
                    `${res.accepted} morceaux à chercher, c’est parti`,
                    `Looking up ${res.accepted} ${res.accepted === 1 ? 'track' : 'tracks'}, here we go`,
                  ),
                )
                setText('')
                void navigate('/downloads')
              },
              onError: (err) => {
                toast.error(err.message)
              },
            },
          )
        }}
      >
        <h2 className="text-lg font-semibold">{t('Liste de morceaux', 'Track list')}</h2>
        <label className="block">
          <span className="mb-1.5 block text-sm text-[var(--color-fg-muted)]">
            {t(
              'Un morceau par ligne, au format « Artiste - Titre »',
              'One track per line, as “Artist - Title”',
            )}
          </span>
          <textarea
            required
            rows={8}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
            }}
            placeholder={t(
              'Meryl - EDF (Riddim Remix)\nT-Jy - La vie que je mérite',
              'Daft Punk - Get Lucky\nQueen - Bohemian Rhapsody',
            )}
            className={`${inputClass} h-auto resize-y py-3 font-mono text-sm leading-relaxed`}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm text-[var(--color-fg-muted)]">
            {t('Créer une playlist (facultatif)', 'Create a playlist (optional)')}
          </span>
          <input
            value={playlistName}
            onChange={(e) => {
              setPlaylistName(e.target.value)
            }}
            placeholder={t('Nom de la playlist', 'Playlist name')}
            className={inputClass}
          />
        </label>
        <div className="flex items-center justify-between gap-4">
          <span className="text-sm text-[var(--color-fg-muted)] tabular-nums">
            {t(`${lineCount} lignes`, `${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`)}
          </span>
          <PrimaryButton type="submit" disabled={!lineCount || importText.isPending}>
            {t('Importer la liste', 'Import list')}
          </PrimaryButton>
        </div>
      </form>

      <form
        className="glass space-y-4 rounded-[var(--radius-card)] p-5 md:p-6"
        onSubmit={(e) => {
          e.preventDefault()
          importPlaylist.mutate(
            { url: url.trim(), create_playlist: createPlaylist },
            {
              onSuccess: () => {
                toast.info(
                  t(
                    'Lecture de la playlist : chaque titre est cherché puis téléchargé',
                    'Reading the playlist: each track is looked up, then downloaded',
                  ),
                )
                setUrl('')
                void navigate('/downloads')
              },
              onError: (err) => {
                toast.error(err.message)
              },
            },
          )
        }}
      >
        <div>
          <h2 className="text-lg font-semibold">
            {t('Playlist ou album d’une autre app', 'Playlist or album from another app')}
          </h2>
          <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
            {t(
              'Spotify, Deezer, Apple Music, YouTube Music ou YouTube. Partager → Copier le lien, puis colle-le ici. La playlist doit être publique ; chez Spotify et Apple Music, les 100 premiers titres environ.',
              'Spotify, Deezer, Apple Music, YouTube Music or YouTube. Share → Copy link, then paste it here. The playlist must be public; for Spotify and Apple Music, roughly the first 100 tracks.',
            )}
          </p>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-sm text-[var(--color-fg-muted)]">
            {t('Lien de la playlist', 'Playlist link')}
          </span>
          <input
            required
            type="url"
            inputMode="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value)
            }}
            placeholder="https://open.spotify.com/playlist/…"
            className={inputClass}
          />
        </label>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={createPlaylist}
            onChange={(e) => {
              setCreatePlaylist(e.target.checked)
            }}
            className="size-5 accent-[var(--color-accent)]"
          />
          {t('Recréer la playlist dans musX', 'Recreate the playlist in musX')}
        </label>
        <div className="flex justify-end">
          <PrimaryButton type="submit" disabled={!url.trim() || importPlaylist.isPending}>
            {t('Importer la playlist', 'Import playlist')}
          </PrimaryButton>
        </div>
      </form>
    </section>
  )
}
