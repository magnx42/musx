import { Ellipsis, Share, SquarePlus, X } from 'lucide-react'
import { useState, useSyncExternalStore, type ReactNode } from 'react'

import { currentInstallTarget, hideHint, isHintHidden, type InstallTarget } from '@/lib/install'
import { t } from '@/lib/i18n'
import { usePlayer } from '@/stores/player'
import { Logo } from '@/ui/Logo'
import { GhostButton, PrimaryButton } from '@/ui/primitives'

/** Chrome Android seulement : absent des types du DOM. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<unknown>
}

/** Chrome l'envoie dès le chargement, souvent avant l'affichage de l'app : écouté tout de suite. */
let installPrompt: InstallPromptEvent | null = null
const promptListeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    if (currentInstallTarget() !== 'android') return
    event.preventDefault()
    installPrompt = event as InstallPromptEvent
    for (const listener of promptListeners) listener()
  })
}

function subscribePrompt(listener: () => void) {
  promptListeners.add(listener)
  return () => {
    promptListeners.delete(listener)
  }
}

function Key({ children }: { children: ReactNode }) {
  return (
    <span className="mx-0.5 inline-flex items-center gap-1 rounded-lg bg-white/10 px-1.5 py-0.5 align-middle font-medium text-[var(--color-fg)] [&>svg]:size-4">
      {children}
    </span>
  )
}

function steps(target: Exclude<InstallTarget, null>): ReactNode[] {
  const add = (
    <>
      {t('Touche', 'Tap')}{' '}
      <Key>
        <SquarePlus aria-hidden="true" />
        {t('Sur l’écran d’accueil', 'Add to Home Screen')}
      </Key>
      {target === 'safari' && t(' (dans « En voir plus »)', ' (under “View More”)')}
    </>
  )
  const share = (
    <Key>
      <Share aria-hidden="true" />
      {t('Partager', 'Share')}
    </Key>
  )
  const confirm = t(
    'Touche « Ajouter », ouvre musX depuis son icône et reconnecte-toi une fois.',
    'Tap “Add”, open musX from its icon and sign in once more.',
  )
  switch (target) {
    case 'safari':
      return [
        <>
          {t('En bas de Safari, touche', 'At the bottom of Safari, tap')}{' '}
          <Key>
            <Ellipsis aria-label={t('Plus', 'More')} />
          </Key>{' '}
          {t('puis', 'then')} {share}
        </>,
        add,
        confirm,
      ]
    case 'safari-old':
      return [
        <>
          {t('Dans la barre de Safari, touche', 'In the Safari toolbar, tap')} {share}
        </>,
        add,
        confirm,
      ]
    case 'ios-other':
      return [
        <>
          {t('Dans la barre d’adresse, touche', 'In the address bar, tap')} {share}
        </>,
        add,
        confirm,
      ]
    case 'android':
      return [
        t('Ouvre le menu ⋮ du navigateur.', 'Open the browser’s ⋮ menu.'),
        t('Touche « Ajouter à l’écran d’accueil ».', 'Tap “Add to Home screen”.'),
        t('Confirme, puis ouvre musX depuis son icône.', 'Confirm, then open musX from its icon.'),
      ]
  }
}

/** Bulle d'aide pour ceux qui utilisent encore musX dans le navigateur du téléphone (D-073). */
export function InstallHint() {
  const [target] = useState(currentInstallTarget)
  const [hidden, setHidden] = useState(isHintHidden)
  const prompt = useSyncExternalStore(subscribePrompt, () => installPrompt)
  const fullscreen = usePlayer((s) => s.fullscreen)

  if (!target || hidden || fullscreen) return null

  const close = (forever: boolean) => {
    hideHint(forever)
    setHidden(true)
  }

  return (
    <aside
      aria-labelledby="install-title"
      className="glass-menu toast-in fixed inset-x-3 bottom-[calc(var(--space-player-mobile)+0.5rem)] z-[35] mx-auto max-w-sm rounded-[var(--radius-card)] p-4"
    >
      <div className="flex items-center gap-3">
        <Logo className="size-9 shrink-0" />
        <h2 id="install-title" className="min-w-0 flex-1 leading-tight font-semibold">
          {t('Mets musX sur ton écran d’accueil', 'Put musX on your Home Screen')}
        </h2>
        <button
          type="button"
          aria-label={t('Fermer', 'Close')}
          onClick={() => {
            close(false)
          }}
          className="press -mt-1 -mr-1 grid size-11 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-white/8"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>
      <p className="mt-1 text-sm text-[var(--color-fg-muted)]">
        {t('Elle s’ouvre en plein écran, comme une vraie app.', 'It opens full screen, like a real app.')}
      </p>
      {!prompt && (
        <ol className="mt-3 space-y-2.5 text-sm leading-relaxed text-[var(--color-fg-muted)]">
          {steps(target).map((step, index) => (
            <li key={index} className="flex gap-2.5">
              <span
                aria-hidden="true"
                className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-[var(--color-accent)] text-xs font-semibold text-[var(--color-accent-fg)]"
              >
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-3 flex items-center justify-end gap-2">
        <GhostButton
          onClick={() => {
            close(true)
          }}
        >
          {t('Ne plus afficher', 'Don’t show again')}
        </GhostButton>
        {prompt && (
          <PrimaryButton
            onClick={() => {
              void prompt.prompt()
              close(false)
            }}
          >
            {t('Installer', 'Install')}
          </PrimaryButton>
        )}
      </div>
    </aside>
  )
}
