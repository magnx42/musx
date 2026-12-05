import { useState } from 'react'

import { currentTrack, usePlayer } from '@/stores/player'

/**
 * Fond ambiant de toute l'app : la pochette en cours, très floutée et saturée, posée sur le fond
 * Tokyo Night. Fondu croisé au changement de morceau (l'ancienne reste dessous le temps du fondu).
 * Coût maîtrisé : une seule image (544 px) étirée et floutée par le GPU, aucune animation continue.
 */
export function AmbientBackground() {
  const cover = usePlayer((s) => currentTrack(s)?.cover_small_url ?? currentTrack(s)?.cover_url ?? null)
  const [layers, setLayers] = useState<string[]>(cover ? [cover] : [])
  // Nouvelle pochette : on l'empile au rendu (l'ancienne reste dessous le temps du fondu).
  if (cover && layers[layers.length - 1] !== cover) setLayers([...layers.slice(-1), cover])

  return (
    <div aria-hidden="true" className="ambient pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {layers.map((url, i) => (
        <img
          key={url}
          src={url}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          className={`absolute inset-0 size-full scale-125 object-cover opacity-45 blur-[90px] saturate-[1.7] ${
            i === layers.length - 1 ? 'ambient-in' : ''
          }`}
        />
      ))}
      {/* Voile : garde le texte lisible quelle que soit la pochette (claire ou saturée). */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,transparent_0%,oklch(0.13_0.04_284/0.55)_55%,oklch(0.11_0.04_284/0.92)_100%)]" />
    </div>
  )
}
