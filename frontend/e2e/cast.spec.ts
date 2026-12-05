import { expect, test, type Page } from '@playwright/test'

/** musX sur la télé (D-041) : jumelage par code, puis la télé pilotée depuis le téléphone. */
const letters = () =>
  Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')

async function login(page: Page, username: string) {
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill(username)
  await page.getByLabel('Mot de passe').fill('e2e-password-solide')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page).toHaveURL(/\/$/)
}

const bar = (page: Page) => page.getByRole('region', { name: 'Lecteur' })

async function controls(page: Page, isMobile: boolean) {
  if (!isMobile) return bar(page)
  const fullscreen = page.getByRole('dialog', { name: 'Lecteur' })
  if (!(await fullscreen.isVisible())) {
    await bar(page)
      .getByRole('button', { name: /^Ouvrir le lecteur : / })
      .click()
  }
  return fullscreen
}

test('diffuser sur la télé : jumelage, lecture et paroles pilotées du téléphone', async ({
  page,
  browser,
  browserName,
  isMobile,
}) => {
  test.setTimeout(120_000)
  const suffix = browserName === 'webkit' ? 'webkit' : 'chromium'
  // La télé : un navigateur de bureau, sans compte.
  const tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const tv = await tvContext.newPage()
  // Son de la télé servi par extraits PCM (D-055) : on les compte dès l'ouverture.
  let pcmChunks = 0
  tv.on('response', (r) => {
    if (r.url().includes('/api/pcm?') && r.ok()) pcmChunks++
  })
  await tv.goto('/tv')
  // Le code s'affiche une fois reçu du serveur (des points d'ici là).
  await expect(tv.getByLabel('Code de jumelage')).toHaveText(/^\d{6}$/, { timeout: 15_000 })
  const code = (await tv.getByLabel('Code de jumelage').textContent()) ?? ''

  // Le téléphone : un morceau, puis Diffuser → Ajouter une télé → code.
  await login(page, `cast-${suffix}`)
  const query = `tele ${suffix} ${letters()}`
  await page.goto(`/search?q=${encodeURIComponent(query)}`)
  await page
    .getByRole('button', { name: /^Actions pour / })
    .first()
    .click()
  await page.getByRole('button', { name: 'Télécharger', exact: true }).click()
  await expect(page.getByLabel('Dans la bibliothèque').first()).toBeVisible({ timeout: 15_000 })
  const title = query.replace(/\b\w/g, (c) => c.toUpperCase())
  await page.goto('/library/tracks?sort=title')
  await page.getByLabel('Filtrer la bibliothèque').fill(query)
  await expect(page.getByRole('button', { name: /^Lire / })).toHaveCount(1, { timeout: 15_000 })
  await page.getByRole('button', { name: `Lire ${title}`, exact: true }).click()
  await expect(bar(page)).toContainText(title)
  let phone = await controls(page, isMobile)
  await phone.getByRole('button', { name: 'Pause' }).click()

  await phone.getByRole('button', { name: 'Diffuser sur une télé' }).click()
  const dialog = page.getByRole('dialog', { name: 'Diffuser sur une télé' })
  await dialog.getByRole('button', { name: 'Ajouter une télé' }).click()
  await dialog.getByLabel('Code affiché sur la télé').fill(code)
  await dialog.getByRole('button', { name: 'Connecter' }).click()

  // La télé est connectée au compte : on active le son (touche OK).
  await tv.getByRole('button', { name: 'Activer le son' }).click({ timeout: 15_000 })
  await expect(tv.getByText('Sur ton téléphone : Diffuser')).toBeVisible()

  // Le téléphone voit la télé et lance la diffusion : la télé affiche le morceau.
  await dialog.getByRole('button', { name: 'Télé', exact: true }).click({ timeout: 15_000 })
  await expect(tv.getByRole('heading', { name: title })).toBeVisible({ timeout: 15_000 })

  // Lecture pilotée du téléphone.
  phone = await controls(page, isMobile)
  await phone.getByRole('button', { name: 'Lecture' }).click()
  await expect(tv.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 10_000 })
  // Le son joue vraiment sur la télé : la position avance, servie par extraits PCM (D-055).
  const slider = tv.getByLabel('Position dans le morceau')
  const at = async () => Number(await slider.inputValue())
  const before = await at()
  await expect.poll(at, { timeout: 15_000 }).toBeGreaterThan(before + 1.5)
  expect(pcmChunks).toBeGreaterThan(0)

  // Paroles affichées / masquées sur la télé.
  await phone.getByRole('button', { name: /^Diffusé sur / }).click()
  const casting = page.getByRole('dialog', { name: /^Diffusé sur / })
  await casting.getByRole('radio', { name: 'Paroles' }).click()
  await expect(tv.getByRole('region', { name: 'Paroles' })).toBeVisible({ timeout: 10_000 })
  // Karaoké : l'instrumental est demandé au serveur, l'écran karaoké s'affiche sur la télé.
  const karaoke = tv.waitForRequest(
    (r) => /\/api\/tracks\/\d+\/karaoke$/.test(r.url()) && r.method() === 'POST',
  )
  await casting.getByRole('radio', { name: 'Karaoké' }).click()
  await expect(tv.getByRole('region', { name: 'Karaoké' })).toBeVisible({ timeout: 10_000 })
  await karaoke
  await casting.getByRole('radio', { name: 'Pochette' }).click()
  await expect(tv.getByRole('region', { name: 'Paroles' })).toHaveCount(0, { timeout: 10_000 })
  await expect(tv.getByRole('region', { name: 'Karaoké' })).toHaveCount(0, { timeout: 10_000 })

  // Arrêt : la télé se met en pause.
  await casting.getByRole('button', { name: 'Arrêter la diffusion' }).click()
  await expect(tv.getByRole('button', { name: 'Lecture' })).toBeVisible({ timeout: 10_000 })
  await tvContext.close()
})
