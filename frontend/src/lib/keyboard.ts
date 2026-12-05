/**
 * Clavier virtuel ouvert (mobile) : `data-keyboard` sur <html> tant que le clavier est à l'écran.
 * Sur iOS, les éléments fixés en bas remontent au-dessus du clavier quand on fait défiler : la
 * barre d'onglets se masque, le lecteur descend à sa place.
 */

const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

export function opensKeyboard(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false
  if (element instanceof HTMLTextAreaElement) return !element.readOnly
  if (element instanceof HTMLInputElement) return !element.readOnly && !NON_TEXT_INPUTS.has(element.type)
  // Sélecteur plutôt que `isContentEditable`, absent de certains environnements (jsdom).
  return element.closest('[contenteditable]:not([contenteditable="false"])') !== null
}

/** Hauteur masquée au-delà de laquelle on considère que le clavier est à l'écran (px). */
const KEYBOARD_MIN_PX = 120

/**
 * Clavier réellement affiché : un champ de texte a le focus ET la zone visible a rétréci.
 * Le focus seul ne suffit pas : iOS peut focaliser un champ (autofocus) sans ouvrir le clavier.
 */
export function keyboardShown(focused: Element | null, windowHeight: number, viewportHeight: number) {
  return opensKeyboard(focused) && windowHeight - viewportHeight > KEYBOARD_MIN_PX
}

export function watchVirtualKeyboard() {
  const viewport = window.visualViewport
  if (!viewport || !window.matchMedia('(pointer: coarse)').matches) return
  const root = document.documentElement
  const sync = () => {
    if (keyboardShown(document.activeElement, window.innerHeight, viewport.height)) {
      root.dataset.keyboard = ''
    } else delete root.dataset.keyboard
  }
  viewport.addEventListener('resize', sync)
  document.addEventListener('focusin', sync)
  // Le focus passe d'un champ à l'autre : on attend que le nouveau soit actif.
  document.addEventListener('focusout', () => {
    queueMicrotask(sync)
  })
}
