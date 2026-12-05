import { afterEach, describe, expect, it } from 'vitest'

import { keyboardShown, opensKeyboard } from './keyboard'

describe('opensKeyboard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('les champs de texte ouvrent le clavier', () => {
    document.body.innerHTML = '<input type="search"><input><textarea></textarea><input type="email">'
    for (const element of document.body.children) expect(opensKeyboard(element)).toBe(true)
  })

  it('les boutons, cases et curseurs ne l’ouvrent pas', () => {
    document.body.innerHTML =
      '<input type="checkbox"><input type="range"><button></button><input readonly><div></div>'
    for (const element of document.body.children) expect(opensKeyboard(element)).toBe(false)
  })

  it('rien de focalisé : pas de clavier', () => {
    expect(opensKeyboard(null)).toBe(false)
  })

  it('champ focalisé sans clavier à l’écran (autofocus iOS) : pas de clavier', () => {
    document.body.innerHTML = '<input type="search">'
    const field = document.body.firstElementChild
    expect(keyboardShown(field, 844, 844)).toBe(false)
    expect(keyboardShown(field, 844, 500)).toBe(true)
    expect(keyboardShown(null, 844, 500)).toBe(false)
  })
})
