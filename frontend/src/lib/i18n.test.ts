import { afterEach, describe, expect, it } from 'vitest'

import { getLanguage, locale, setLanguageForTests, t } from './i18n'

describe('i18n', () => {
  afterEach(() => {
    setLanguageForTests('fr')
  })

  it('renvoie le français par défaut', () => {
    expect(getLanguage()).toBe('fr')
    expect(t('Réglages', 'Settings')).toBe('Réglages')
    expect(locale()).toBe('fr-FR')
  })

  it('renvoie l’anglais quand la langue est en', () => {
    setLanguageForTests('en')
    expect(t('Réglages', 'Settings')).toBe('Settings')
    expect(locale()).toBe('en-US')
  })
})
