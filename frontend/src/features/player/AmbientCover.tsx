import type { Track } from '@/lib/types'

/** Fond du lecteur plein écran (et de la télé). */
export function AmbientCover({ track }: { track: Track }) {
  return (
    <>
      {/*
        Ambiance : deux halos de la pochette qui dérivent lentement (flou appliqué sur un petit
        calque puis agrandi : léger pour le GPU du téléphone), une lueur de la couleur de la
        pochette (toujours vive, même pour une pochette grise) et une contre-lueur violette,
        un vignettage qui recentre le regard et un grain qui évite les bandes du dégradé.
      */}
      <div aria-hidden="true" className="absolute inset-0 overflow-hidden bg-[var(--color-night-950)]">
        {track.cover_url && (
          <div key={track.cover_url} className="ambient-in absolute inset-0">
            <img
              src={track.cover_small_url ?? track.cover_url}
              alt=""
              className="fs-halo fs-halo-a absolute top-[-14%] left-[-8%] size-[38vmax] object-cover opacity-65 blur-2xl saturate-[1.8]"
            />
            <img
              src={track.cover_small_url ?? track.cover_url}
              alt=""
              className="fs-halo fs-halo-b absolute right-[-10%] bottom-[-14%] size-[34vmax] rotate-180 object-cover opacity-55 blur-2xl saturate-[1.8]"
            />
          </div>
        )}
        <div className="fs-glow absolute inset-0" />
        <div className="absolute inset-0 bg-[radial-gradient(120%_95%_at_32%_42%,transparent_25%,oklch(0.13_0.035_292/0.72)_70%,oklch(0.1_0.03_292/0.94)_100%)]" />
        {/* Bas plus sombre : titre, temps et commandes restent lisibles quelle que soit la pochette. */}
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[oklch(0.11_0.03_292/0.82)] to-transparent" />
        <div className="fs-grain absolute inset-0" />
      </div>
    </>
  )
}
