import { expect, test, type Page } from '@playwright/test'

/** Écouter ensemble (D-037) : deux comptes, deux navigateurs, une seule lecture. */
const letters = () =>
  Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')

async function login(page: Page, username: string) {
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill(username)
  await page.getByLabel('Mot de passe').fill('e2e-password-solide')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page).toHaveURL(/\/$/)
}

async function seed(page: Page, prefix: string, count: number): Promise<string[]> {
  const titles: string[] = []
  for (let i = 1; i <= count; i++) {
    const query = `${prefix} ${String(i)}`
    await page.goto(`/search?q=${encodeURIComponent(query)}`)
    await page
      .getByRole('button', { name: /^Actions pour / })
      .first()
      .click()
    await page.getByRole('button', { name: 'Télécharger', exact: true }).click()
    await expect(page.getByLabel('Dans la bibliothèque').first()).toBeVisible({ timeout: 15_000 })
    titles.push(query.replace(/\b\w/g, (c) => c.toUpperCase()))
  }
  return titles
}

/** Appel d'API avec la session de la page (cookie) et son jeton CSRF. */
async function request(page: Page, method: string, path: string, data?: unknown): Promise<unknown> {
  const cookies = await page.context().cookies()
  const csrf = cookies.find((c) => c.name.endsWith('musix_csrf'))?.value ?? ''
  const response = await page.request.fetch(path, {
    method,
    headers: { 'X-CSRF-Token': csrf },
    ...(data === undefined ? {} : { data }),
  })
  return response.ok() && response.status() !== 204 ? response.json() : null
}

const bar = (page: Page) => page.getByRole('region', { name: 'Lecteur' })

/** Commandes complètes : barre du bas sur desktop, lecteur plein écran sur mobile. */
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

test('écouter ensemble : lecture, pause et saut suivis chez l’ami', async ({
  page,
  browser,
  browserName,
  isMobile,
}) => {
  test.setTimeout(120_000)
  const suffix = browserName === 'webkit' ? 'webkit' : 'chromium'
  await login(page, `ensemble-${suffix}`)
  // Repartir d'une écoute vide (un passage précédent raté a pu en laisser une ouverte).
  await request(page, 'POST', '/api/together/leave')
  const prefix = `ensemble ${suffix} ${letters()}`
  const [first = '', second = ''] = await seed(page, prefix, 2)
  await page.goto('/library/tracks?sort=title')
  await page.getByLabel('Filtrer la bibliothèque').fill(prefix)
  // Filtre appliqué (sinon « Lire » lance toute la bibliothèque) : nos deux morceaux seuls.
  await expect(page.getByRole('button', { name: /^Lire / })).toHaveCount(2, { timeout: 15_000 })
  await page.getByRole('button', { name: `Lire ${first}`, exact: true }).click({ timeout: 15_000 })
  await expect(bar(page)).toContainText(first)
  // Morceaux de test de 12 s : l'hôte se met en pause, sinon le morceau serait fini avant que
  // l'ami ait rejoint.
  let host = await controls(page, isMobile)
  // Sous charge, la lecture met parfois quelques secondes à démarrer : on attend qu'elle tourne.
  await host.getByRole('button', { name: 'Pause' }).click({ timeout: 30_000 })
  await expect(host.getByRole('button', { name: 'Lecture' })).toBeVisible()

  // Inviter est réservé aux amis : demande envoyée par l'hôte, acceptée par l'ami.
  const context = await browser.newContext({ ...(isMobile ? { isMobile, hasTouch: true } : {}) })
  const friendSetup = await context.newPage()
  await login(friendSetup, `ami-${suffix}`)
  await request(friendSetup, 'POST', '/api/together/leave')
  await request(page, 'POST', '/api/friends/requests', { username: `ami-${suffix}` })
  const pending = (await request(friendSetup, 'GET', '/api/friends')) as {
    incoming: { id: number }[]
  }
  for (const r of pending.incoming) {
    await request(friendSetup, 'POST', `/api/friends/requests/${String(r.id)}/accept`)
  }
  await friendSetup.close()

  // L'hôte invite son ami (en repartant d'une écoute neuve si une précédente traîne).
  host = await controls(page, isMobile)
  const dialog = page.getByRole('dialog', { name: 'Écouter ensemble' })
  await host.getByRole('button', { name: /^(Écouter ensemble|Écoute avec)/ }).click()
  const leave = dialog.getByRole('button', { name: 'Quitter l’écoute' })
  if (await leave.isVisible()) {
    await leave.click()
    await expect(dialog).toBeHidden()
    host = await controls(page, isMobile)
    await host.getByRole('button', { name: 'Écouter ensemble' }).click()
  }
  await dialog
    .getByRole('listitem')
    .filter({ hasText: `ami-${suffix}` })
    .getByRole('button', { name: /^(Inviter|Relancer)$/ })
    .click()
  await expect(dialog.getByText('Invitation envoyée').first()).toBeVisible()
  await dialog.getByRole('button', { name: 'Fermer' }).click()

  // L'ami rejoint : même morceau, en pause comme chez l'hôte.
  // Même contexte que la mise en place des amis : déjà connecté.
  const friend = await context.newPage()
  await friend.goto('/')
  const invite = friend.getByRole('alert').filter({ hasText: 't’invite à écouter ensemble' })
  await invite.getByRole('button', { name: 'Rejoindre' }).click()
  await expect(bar(friend)).toContainText(first, { timeout: 30_000 })
  await expect(bar(friend).getByRole('button', { name: 'Lecture' })).toBeVisible({ timeout: 10_000 })

  // Lecture chez l'hôte → lecture chez l'ami ; pause → pause.
  host = await controls(page, isMobile)
  await host.getByRole('button', { name: 'Lecture' }).click()
  await expect(bar(friend).getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 10_000 })
  await host.getByRole('button', { name: 'Pause' }).click()
  await expect(bar(friend).getByRole('button', { name: 'Lecture' })).toBeVisible({ timeout: 10_000 })

  // Morceau suivant chez l'hôte → même morceau chez l'ami.
  await host.getByRole('button', { name: 'Suivant' }).click()
  await expect(bar(friend)).toContainText(second, { timeout: 15_000 })
  // Fin propre : l'ami quitte (le test suivant repart d'une écoute vide).
  await request(friend, 'POST', '/api/together/leave')
  await request(page, 'POST', '/api/together/leave')
  await context.close()
})
