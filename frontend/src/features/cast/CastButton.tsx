import { Cast, MicVocal, Plus, TextQuote, Tv } from 'lucide-react'
import { useEffect, useState } from 'react'

import {
  castView,
  claimCode,
  listDevices,
  startCasting,
  stopCasting,
  useCast,
  type CastDevice,
} from '@/audio/cast'
import { t } from '@/lib/i18n'
import { toast } from '@/stores/toasts'
import { Dialog, GhostButton, PrimaryButton, inputClass } from '@/ui/primitives'

/** Bouton « Diffuser » du lecteur : choisir une télé, la jumeler, la piloter (D-041). */
export function CastButton({ className = '' }: { className?: string }) {
  const target = useCast((s) => s.target)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true)
        }}
        aria-label={
          target
            ? t(`Diffusé sur ${target.name}`, `Casting to ${target.name}`)
            : t('Diffuser sur une télé', 'Cast to a TV')
        }
        title={
          target
            ? t(`Diffusé sur ${target.name}`, `Casting to ${target.name}`)
            : t('Diffuser sur une télé', 'Cast to a TV')
        }
        className={`press grid size-11 shrink-0 place-items-center rounded-full transition-colors hover:bg-white/8 ${
          target ? 'bg-[var(--color-accent)]/20 text-[var(--color-pink-300)]' : 'text-[var(--color-fg-muted)]'
        } ${className}`}
      >
        <Cast aria-hidden="true" className="size-5" />
      </button>
      <CastDialog
        open={open}
        onClose={() => {
          setOpen(false)
        }}
      />
    </>
  )
}

function CastDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const target = useCast((s) => s.target)
  const view = useCast((s) => s.view)
  const [devices, setDevices] = useState<CastDevice[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    let alive = true
    const load = () => {
      listDevices()
        .then((list) => {
          if (alive) setDevices(list)
        })
        .catch(() => undefined)
    }
    load()
    const timer = window.setInterval(load, 4000) // une télé qui vient d'être jumelée apparaît seule
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [open])

  const online = (devices ?? []).filter((d) => d.online)

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        target
          ? t(`Diffusé sur ${target.name}`, `Casting to ${target.name}`)
          : t('Diffuser sur une télé', 'Cast to a TV')
      }
    >
      {target ? (
        <div className="space-y-4">
          <p className="text-sm text-[var(--color-fg-muted)]">
            {t(
              'Le son et l’affichage sont sur la télé (automix compris). Ce téléphone est la télécommande : lecture, saut, déplacement, file d’attente et volume pilotent la télé.',
              'Sound and display are on the TV (automix included). This phone is the remote: play, skip, seek, queue and volume control the TV.',
            )}
          </p>
          <div
            role="radiogroup"
            aria-label={t('Affichage sur la télé', 'TV display')}
            className="flex flex-wrap gap-2"
          >
            {(
              [
                ['cover', t('Pochette', 'Cover')],
                ['lyrics', t('Paroles', 'Lyrics')],
                ['karaoke', t('Karaoké', 'Karaoke')],
                ['queue', t('À suivre', 'Up next')],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={view === value}
                onClick={() => {
                  castView(value)
                  useCast.setState({ view: value })
                }}
                className={`press flex h-11 items-center gap-2 rounded-[var(--radius-pill)] px-4 text-sm font-medium transition-colors ${
                  view === value ? 'bg-[var(--color-accent)] text-white' : 'bg-white/8 hover:bg-white/12'
                }`}
              >
                {value === 'lyrics' && <TextQuote aria-hidden="true" className="size-4" />}
                {value === 'karaoke' && <MicVocal aria-hidden="true" className="size-4" />}
                {label}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <GhostButton
              onClick={() => {
                stopCasting()
                onClose()
              }}
            >
              {t('Arrêter la diffusion', 'Stop casting')}
            </GhostButton>
          </div>
        </div>
      ) : adding ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            setBusy(true)
            claimCode(code)
              .then(() => {
                toast.success(
                  t('Télé connectée : elle apparaît dans la liste', 'TV connected: it now shows in the list'),
                )
                setAdding(false)
                setCode('')
              })
              .catch((err: unknown) => {
                toast.error(err instanceof Error ? err.message : String(err))
              })
              .finally(() => {
                setBusy(false)
              })
          }}
        >
          <p className="text-sm text-[var(--color-fg-muted)]">
            {t(
              'Sur la télé, ouvre le navigateur à l’adresse de musX suivie de ',
              'On the TV, open the browser at your musX address followed by ',
            )}
            <code>/tv</code>
            {t(', puis tape ici le code à 6 chiffres affiché.', ', then enter the 6-digit code shown there.')}
          </p>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            aria-label={t('Code affiché sur la télé', 'Code shown on the TV')}
            placeholder="123456"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, ''))
            }}
            className={`${inputClass} text-center font-mono text-2xl tracking-[0.4em]`}
          />
          <div className="flex justify-end gap-2">
            <GhostButton
              onClick={() => {
                setAdding(false)
              }}
            >
              {t('Retour', 'Back')}
            </GhostButton>
            <PrimaryButton type="submit" disabled={code.length !== 6 || busy}>
              {t('Connecter', 'Connect')}
            </PrimaryButton>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <ul className="space-y-1">
            {devices === null && (
              <li className="px-2 py-3 text-sm text-[var(--color-fg-muted)]">
                {t('Recherche…', 'Searching…')}
              </li>
            )}
            {devices !== null && online.length === 0 && (
              <li className="px-2 py-3 text-sm text-[var(--color-fg-muted)]">
                {t('Aucune télé allumée sur musX. Ouvre ', 'No TV running musX. Open ')}
                <code>/tv</code>
                {t(' sur la télé.', ' on the TV.')}
              </li>
            )}
            {online.map((device) => (
              <li key={device.device_id}>
                <button
                  type="button"
                  onClick={() => {
                    startCasting(device)
                    toast.success(t(`Diffusion sur ${device.name}`, `Casting to ${device.name}`))
                    onClose()
                  }}
                  className="press flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 text-left hover:bg-white/6"
                >
                  <span className="grid size-10 place-items-center rounded-xl bg-white/8">
                    <Tv aria-hidden="true" className="size-5" />
                  </span>
                  <span className="font-medium">{device.name}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex justify-between gap-2">
            <GhostButton
              onClick={() => {
                setAdding(true)
              }}
            >
              <Plus aria-hidden="true" className="size-4" />
              {t('Ajouter une télé', 'Add a TV')}
            </GhostButton>
            <GhostButton onClick={onClose}>{t('Fermer', 'Close')}</GhostButton>
          </div>
        </div>
      )}
    </Dialog>
  )
}
