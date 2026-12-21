import { expect, test, type Page } from '@playwright/test'

// Rétro de l'année et égaliseur (D-063).

async function login(page: Page, username = 'e2e') {
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill(username)
  await page.getByLabel('Mot de passe').fill('e2e-password-solide')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page).toHaveURL(/\/$/)
}

const unique = () =>
  Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')

/** Télécharge un morceau factice (12 s) et le lance depuis la bibliothèque. */
async function playOne(page: Page, prefix: string): Promise<void> {
  await page.goto(`/search?q=${encodeURIComponent(prefix)}`)
  await page
    .getByRole('button', { name: /^Actions pour / })
    .first()
    .click()
  await page.getByRole('button', { name: 'Télécharger', exact: true }).click()
  await expect(page.getByLabel('Dans la bibliothèque').first()).toBeVisible({ timeout: 15_000 })
  const title = prefix.replace(/\b\w/g, (c) => c.toUpperCase())
  await page.goto('/library/tracks?sort=title')
  await page.getByLabel('Filtrer la bibliothèque').fill(prefix)
  await page.getByRole('button', { name: `Lire ${title}`, exact: true }).click({ timeout: 15_000 })
}

test('rétro : une écoute comptée, puis la story jusqu’à la carte finale', async ({ page, browserName }) => {
  test.setTimeout(90_000)
  await login(page)
  // L'écoute est comptée à mi-morceau (6 s) et envoie le décalage horaire de l'appareil.
  const played = page.waitForRequest((r) => r.url().endsWith('/played') && r.method() === 'POST', {
    timeout: 30_000,
  })
  await playOne(page, `retro ${browserName} ${unique()}`)
  const body = (await played).postDataJSON() as { utc_offset_min: number }
  expect(body.utc_offset_min).toBe(await page.evaluate(() => -new Date().getTimezoneOffset()))

  const year = new Date().getFullYear()
  await page.goto('/')
  await page.goto(`/retro/${String(year)}`)
  const story = page.getByRole('dialog', { name: `Rétro ${String(year)}` })
  await expect(story.getByRole('heading', { name: `Ton ${String(year)}, mixé.` })).toBeVisible()
  await story.getByRole('button', { name: 'Sans la musique' }).click()
  await expect(story.getByText('Le compteur')).toBeVisible()
  await expect(story.getByText('minutes d’écoute')).toBeVisible()
  // On avance au clavier jusqu'à la carte (les écrans sans données sont sautés).
  const replay = story.getByRole('button', { name: 'Revoir' })
  for (let i = 0; i < 12 && !(await replay.isVisible()); i++) {
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(250)
  }
  await expect(replay).toBeVisible()
  await expect(story.getByText('Ton profil')).toBeVisible()
  await expect(story.getByRole('button', { name: `Lire ton top ${String(year)}` })).toBeVisible()
  // « Revoir » repart du premier écran de données ; la croix ferme et revient à l'accueil.
  await replay.click()
  await expect(story.getByText('Le compteur')).toBeVisible()
  await story.getByRole('button', { name: 'Fermer' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(story).toBeHidden()
})

test('rétro : « Mix <année> » n’existe que si on appuie sur son bouton', async ({ page, browserName }) => {
  test.setTimeout(90_000)
  const year = String(new Date().getFullYear())
  // Compte à part, un par navigateur : une seule playlist de rétro par compte et par année.
  await login(page, `retro-${browserName}`)
  const played = page.waitForResponse((r) => r.url().endsWith('/played') && r.request().method() === 'POST', {
    timeout: 30_000,
  })
  await playOne(page, `mix ${browserName} ${unique()}`)
  await played

  const names = async () =>
    ((await (await page.request.get('/api/playlists')).json()) as { name: string }[]).map((p) => p.name)
  const openCard = async () => {
    await page.goto(`/retro/${year}`)
    await page.getByRole('button', { name: 'Sans la musique' }).click()
    const replay = page.getByRole('button', { name: 'Revoir' })
    for (let i = 0; i < 12 && !(await replay.isVisible()); i++) {
      await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(250)
    }
    await expect(replay).toBeVisible()
  }
  await openCard()
  expect(await names()).toEqual([]) // toute la rétro regardée : rien n'a été créé

  const cover = page.waitForResponse((r) => r.url().endsWith('/image') && r.request().method() === 'PUT')
  await page.getByRole('button', { name: `Créer la playlist Mix ${year}` }).click()
  await expect(page.getByText(`Playlist « Mix ${year} » ajoutée à ta bibliothèque`)).toBeVisible()
  expect((await cover).status()).toBe(200)
  expect(await names()).toEqual([`Mix ${year}`])

  // Au retour, le bouton ouvre la playlist au lieu d'en créer une deuxième.
  await openCard()
  await page.getByRole('button', { name: `Ouvrir la playlist Mix ${year}` }).click()
  await expect(page).toHaveURL(/\/playlists\/\d+$/)
  await expect(page.getByRole('heading', { name: `Mix ${year}` })).toBeVisible()
  expect(await names()).toEqual([`Mix ${year}`])
})

test('égaliseur : préréglage, réglage fin, gardé sur l’appareil, appliqué au son, remis à plat', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000)
  await login(page)
  await playOne(page, `egaliseur ${browserName} ${unique()}`)
  // Navigation dans l'app (pas de rechargement) : le moteur audio lancé par le clic reste en vie.
  await page.getByRole('button', { name: 'Compte e2e' }).filter({ visible: true }).first().click()
  await page.getByRole('menuitem', { name: 'Réglages' }).filter({ visible: true }).first().click()
  const eq = page.getByRole('region', { name: 'Égaliseur' })
  const reset = eq.getByRole('button', { name: 'Remettre par défaut' })
  await expect(eq.getByRole('button', { name: 'Plat' })).toHaveAttribute('aria-pressed', 'true')
  await expect(reset).toBeDisabled()

  await eq.getByRole('button', { name: 'Voiture' }).click()
  await expect(eq.getByRole('button', { name: 'Voiture' })).toHaveAttribute('aria-pressed', 'true')
  await expect(reset).toBeEnabled()
  const bass = eq.getByRole('slider', { name: 'Graves (60 Hz)' })
  await expect(bass).toHaveAttribute('aria-valuenow', '4')
  await bass.focus()
  await page.keyboard.press('ArrowUp')
  await expect(bass).toHaveAttribute('aria-valuenow', '5')
  await expect(eq.getByText('Personnalisé')).toBeVisible()

  // Le moteur reçoit le réglage : +5 dB sur les graves, préampli à -5 dB contre la saturation.
  const state = () =>
    page.evaluate(
      `(() => { const s = window.__musix.player.equalizerState; return s && [Math.round(s.gains[0] * 10) / 10, Math.round(s.preamp * 100) / 100] })()`,
    )
  await expect.poll(state, { timeout: 10_000 }).toEqual([5, 0.56])

  await page.reload()
  await expect(eq.getByRole('slider', { name: 'Graves (60 Hz)' })).toHaveAttribute('aria-valuenow', '5')
  await reset.click()
  await expect(eq.getByRole('button', { name: 'Plat' })).toHaveAttribute('aria-pressed', 'true')
  await expect(reset).toBeDisabled()
})

test('booster de volume : quelques dB de plus jusqu’au son, gardés sur l’appareil', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000)
  await login(page)
  await playOne(page, `booster ${browserName} ${unique()}`)
  await page.getByRole('button', { name: 'Compte e2e' }).filter({ visible: true }).first().click()
  await page.getByRole('menuitem', { name: 'Réglages' }).filter({ visible: true }).first().click()
  const boost = page.getByRole('region', { name: 'Booster de volume' }).getByRole('slider')
  await expect(boost).toHaveAttribute('aria-valuetext', 'Désactivé')
  const preamp = () =>
    page.evaluate<number | null>(
      `(() => { const s = window.__musix.player.equalizerState; return s && Math.round(s.preamp * 100) / 100 })()`,
    )
  await expect.poll(preamp, { timeout: 10_000 }).toBe(1)
  await boost.fill('6')
  await expect(boost).toHaveAttribute('aria-valuetext', '+6 dB')
  // +6 dB = ×2 en amplitude, avant le limiteur.
  await expect.poll(preamp).toBe(2)
  await page.reload()
  await expect(page.getByRole('region', { name: 'Booster de volume' }).getByRole('slider')).toHaveAttribute(
    'aria-valuetext',
    '+6 dB',
  )
  await page.getByRole('region', { name: 'Booster de volume' }).getByRole('slider').fill('0')
})
