import { useId } from 'react'

/**
 * Symbole musX : un crossfader — deux barres qui se croisent, comme deux morceaux qui se mixent.
 * La barre arrière, violette et en retrait, évite la lecture « bouton fermer ». Vectoriel : net
 * de l'icône d'app au favicon (même dessin que public/icons/*.svg).
 */
export function Logo({ className = '' }: { className?: string }) {
  // Identifiants uniques par instance : deux logos dans la page (dont un masqué) ne doivent pas
  // partager leurs dégradés, sinon le navigateur référence celui qui est invisible.
  const id = useId()
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7a3db3" />
          <stop offset="1" stopColor="#5B2A86" />
        </linearGradient>
        <linearGradient id={`${id}f`} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#C724B1" />
          <stop offset="1" stopColor="#FF7EE3" />
        </linearGradient>
        <filter id={`${id}g`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
      </defs>
      {/* Barre arrière (morceau qui s'efface) */}
      <line x1="14" y1="14" x2="34" y2="34" stroke={`url(#${id}b)`} strokeWidth="8.5" strokeLinecap="round" />
      {/* Lueur puis barre avant (morceau qui arrive), reflet de verre */}
      <line
        x1="14"
        y1="34"
        x2="34"
        y2="14"
        stroke="#FF7EE3"
        strokeOpacity="0.55"
        strokeWidth="9"
        strokeLinecap="round"
        filter={`url(#${id}g)`}
      />
      <line x1="14" y1="34" x2="34" y2="14" stroke={`url(#${id}f)`} strokeWidth="8.5" strokeLinecap="round" />
      <line
        x1="16.5"
        y1="30"
        x2="30"
        y2="16.5"
        stroke="white"
        strokeOpacity="0.35"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** Mot-symbole : « mus » dans la police des titres, le X au dégradé de la marque. */
export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`display ${className}`}>
      mus
      <span className="bg-gradient-to-br from-[var(--color-magenta-500)] to-[var(--color-pink-300)] bg-clip-text text-transparent">
        X
      </span>
    </span>
  )
}
