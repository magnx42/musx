import { Pause, Play, Repeat, Shuffle, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { player } from '@/audio/controller'
import { formatDuration } from '@/lib/format'
import { t } from '@/lib/i18n'
import { currentTrack, usePlayer } from '@/stores/player'
import { IconButton } from '@/ui/primitives'

export function PlayPauseButton({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const playing = usePlayer((s) => s.playing)
  const hasTrack = usePlayer((s) => currentTrack(s) !== null)
  const dims = size === 'lg' ? 'size-18' : 'size-12'
  const icon = size === 'lg' ? 'size-8' : 'size-5'
  return (
    <button
      type="button"
      disabled={!hasTrack}
      onClick={() => void player.toggle()}
      aria-label={playing ? t('Pause', 'Pause') : t('Lecture', 'Play')}
      className={`grid ${dims} shrink-0 place-items-center rounded-full bg-[var(--color-fg)] text-[var(--color-night-950)] shadow-lg shadow-black/30 transition-transform duration-150 active:scale-95 disabled:opacity-40`}
    >
      {playing ? (
        <Pause className={`${icon} fill-current`} />
      ) : (
        <Play className={`${icon} translate-x-px fill-current`} />
      )}
    </button>
  )
}

export function TransportButtons({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const icon = size === 'lg' ? 'size-7' : 'size-5'
  return (
    <div className="flex items-center gap-1">
      <IconButton label={t('Précédent', 'Previous')} onClick={() => void player.previous()}>
        <SkipBack className={`${icon} fill-current`} />
      </IconButton>
      <PlayPauseButton size={size} />
      <IconButton label={t('Suivant', 'Next')} onClick={() => void player.next()}>
        <SkipForward className={`${icon} fill-current`} />
      </IconButton>
    </div>
  )
}

/**
 * Bouton bascule (aléatoire, répétition) : pastille de verre discrète au repos ; active, elle se
 * remplit de la couleur d'ambiance, prend un halo et un point lumineux dessous.
 */
function ModeToggle({
  label,
  active,
  onClick,
  children,
  badge,
}: {
  label: string
  active: boolean
  onClick: () => void
  children: ReactNode
  badge?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={`mode-toggle relative grid size-11 shrink-0 place-items-center rounded-full transition-[background-color,color,box-shadow,transform] duration-200 active:scale-90 ${
        active
          ? 'bg-[var(--color-accent)]/55 text-white ring-1 ring-[var(--color-accent)] ring-inset shadow-[0_0_22px_-2px_var(--color-accent)]'
          : 'bg-white/[0.06] text-[var(--color-fg-muted)] hover:bg-white/10 hover:text-[var(--color-fg)]'
      }`}
    >
      {children}
      {badge && (
        <span className="absolute top-1.5 right-1.5 grid size-3.5 place-items-center rounded-full bg-[var(--color-accent)] text-[9px] leading-none font-bold text-white">
          {badge}
        </span>
      )}
      <span
        aria-hidden="true"
        className={`absolute -bottom-1.5 size-1 rounded-full bg-[var(--color-accent)] transition-opacity duration-200 ${
          active ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </button>
  )
}

export function ShuffleButton() {
  const shuffle = usePlayer((s) => s.shuffle)
  const toggleShuffle = usePlayer((s) => s.toggleShuffle)
  return (
    <ModeToggle
      label={shuffle ? t('Aléatoire activé', 'Shuffle on') : t('Aléatoire', 'Shuffle')}
      active={shuffle}
      onClick={toggleShuffle}
    >
      <Shuffle className="size-[18px]" strokeWidth={2.2} />
    </ModeToggle>
  )
}

export function RepeatButton() {
  const repeat = usePlayer((s) => s.repeat)
  const cycleRepeat = usePlayer((s) => s.cycleRepeat)
  const label = {
    off: t('Répétition désactivée', 'Repeat off'),
    all: t('Répéter la file', 'Repeat queue'),
    one: t('Répéter le morceau', 'Repeat track'),
  }[repeat]
  return (
    <ModeToggle
      label={label}
      active={repeat !== 'off'}
      onClick={cycleRepeat}
      {...(repeat === 'one' ? { badge: '1' } : {})}
    >
      <Repeat className="size-[18px]" strokeWidth={2.2} />
    </ModeToggle>
  )
}

/** Les deux côte à côte (barre de lecture desktop). */
export function ShuffleRepeat() {
  return (
    <div className="flex items-center gap-2">
      <ShuffleButton />
      <RepeatButton />
    </div>
  )
}

/** Curseur de position : affiche la position du store, déplace la tête au relâchement. */
export function SeekBar({ compact = false }: { compact?: boolean }) {
  const position = usePlayer((s) => s.position)
  const duration = usePlayer((s) => currentTrack(s)?.duration_s ?? 0)
  const [dragging, setDragging] = useState<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const value = dragging ?? position
  const percent = duration ? (value / duration) * 100 : 0

  // Validation sur l'événement natif `change` (envoyé une fois au relâchement, APRÈS la dernière
  // valeur). Sur Safari iOS, `pointerup` arrive avant cette dernière valeur : l'affichage restait
  // figé sur la position glissée pendant que le son repartait.
  useEffect(() => {
    const el = input.current
    if (!el) return
    const commit = () => {
      player.seek(Number(el.value))
      setDragging(null)
    }
    el.addEventListener('change', commit)
    return () => {
      el.removeEventListener('change', commit)
    }
  }, [])

  return (
    <div className={`flex items-center gap-3 ${compact ? '' : 'w-full'}`}>
      {!compact && (
        <span className="w-10 text-right font-mono text-xs text-[var(--color-fg-muted)] tabular-nums">
          {formatDuration(value)}
        </span>
      )}
      <input
        type="range"
        min={0}
        max={duration || 1}
        step={0.1}
        value={value}
        disabled={!duration}
        aria-label={t('Position dans le morceau', 'Position in track')}
        aria-valuetext={t(
          `${formatDuration(value)} sur ${formatDuration(duration)}`,
          `${formatDuration(value)} of ${formatDuration(duration)}`,
        )}
        ref={input}
        onChange={(e) => {
          setDragging(Number(e.target.value)) // aperçu pendant le glissement
        }}
        onBlur={() => {
          // Filet de sécurité : jamais d'affichage figé si `change` n'est pas arrivé.
          if (dragging !== null) player.seek(dragging)
          setDragging(null)
        }}
        className="seek h-11 flex-1"
        style={{ ['--progress' as string]: `${percent}%` }}
      />
      {!compact && (
        <span className="w-10 font-mono text-xs text-[var(--color-fg-muted)] tabular-nums">
          {formatDuration(duration)}
        </span>
      )}
    </div>
  )
}

export function VolumeControl() {
  const volume = usePlayer((s) => s.volume)
  const muted = usePlayer((s) => s.muted)
  const setVolume = usePlayer((s) => s.setVolume)
  const toggleMute = usePlayer((s) => s.toggleMute)
  const shown = muted ? 0 : volume
  return (
    <div className="flex items-center gap-1">
      <IconButton
        label={muted ? t('Réactiver le son', 'Unmute') : t('Couper le son', 'Mute')}
        onClick={toggleMute}
      >
        {muted || volume === 0 ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
      </IconButton>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={shown}
        aria-label="Volume"
        aria-valuetext={t(`${Math.round(shown * 100)} %`, `${Math.round(shown * 100)}%`)}
        onChange={(e) => {
          setVolume(Number(e.target.value))
        }}
        className="seek h-11 w-24"
        style={{ ['--progress' as string]: `${shown * 100}%` }}
      />
    </div>
  )
}
