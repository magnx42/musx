import { expect, test, type Page } from '@playwright/test'

/** Écoute en cours partagée avec les amis (D-064). Audio coupé (VITE_MUTE_AUDIO, --mute-audio). */
async function login(page: Page, username: string) {
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill(username)
  await page.getByLabel('Mot de passe').fill('e2e-password-solide')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page).toHaveURL(/\/$/)
}

const unique = () =>
  Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')

test('mes amis voient ce que j’écoute, et plus rien si je le désactive', async ({
  page,
  browser,
  browserName,
}) => {
  test.setTimeout(120_000)
  const me = `ecoute-${browserName === 'webkit' ? 'webkit' : 'chromium'}`
  const pote = `pote-${me}`
  const friendContext = await browser.newContext()
  const friend = await friendContext.newPage()

  // Amis : demande d'un côté, acceptée de l'autre (déjà amis si le test est rejoué).
  await login(page, me)
  await page.goto('/friends')
  await expect(page.getByText('Tes amis voient ce que tu écoutes.')).toBeVisible()
  // Liste chargée (le compte apparaît dans le titre) avant de regarder qui y est.
  const friends = page.getByRole('region', { name: /^Mes amis · \d+/ })
  await expect(friends).toBeVisible()
  const already = (await friends.getByText(pote, { exact: true }).count()) > 0
  if (!already) {
    await page.getByLabel('Pseudo de l’ami à ajouter').fill(pote)
    await page.getByRole('button', { name: 'Ajouter', exact: true }).first().click()
    await expect(page.getByText(`Demande envoyée à ${pote}`)).toBeVisible()
  }
  await login(friend, pote)
  await friend.goto('/friends')
  if (!already) await friend.getByRole('button', { name: 'Accepter' }).first().click()
  await expect(friend.getByRole('region', { name: /^Mes amis/ }).getByText(me, { exact: true })).toBeVisible()

  // Un son (factice, 12 s) dans la bibliothèque, lancé.
  const query = `ecoute ${browserName} ${unique()}`
  const title = query.replace(/\b\w/g, (c) => c.toUpperCase())
  await page.goto(`/search?q=${encodeURIComponent(query)}`)
  await page
    .getByRole('button', { name: /^Actions pour / })
    .first()
    .click()
  await page.getByRole('button', { name: 'Télécharger', exact: true }).click()
  await expect(page.getByLabel('Dans la bibliothèque').first()).toBeVisible({ timeout: 15_000 })
  await page.goto('/library/tracks?sort=title')
  await page.getByLabel('Filtrer la bibliothèque').fill(query)
  await page.getByRole('button', { name: `Lire ${title}`, exact: true }).click({ timeout: 15_000 })
  const bar = page.getByRole('region', { name: 'Lecteur' })
  await bar.getByRole('button', { name: 'Pause' }).click()

  // En face : la carte « en ce moment » (poussée par le flux temps réel), en pause.
  const card = friend.getByRole('article', { name: new RegExp(`^${me} a mis en pause ${title} de`) })
  await expect(card).toBeVisible({ timeout: 10_000 })
  await expect(card.getByText('En pause')).toBeVisible()
  await expect(friend.getByRole('region', { name: /^Mes amis/ }).getByText(title)).toBeVisible()

  // Sur son profil aussi.
  await friend.goto(`/u/${me}`)
  await expect(
    friend.getByRole('article', { name: new RegExp(`^${me} a mis en pause ${title}`) }),
  ).toBeVisible()
  await friend.goto('/friends')

  // Reprise : « En écoute » sans recharger la page de l'ami.
  await bar.getByRole('button', { name: 'Lecture' }).click()
  await expect(friend.getByRole('article', { name: new RegExp(`^${me} écoute ${title} de`) })).toBeVisible({
    timeout: 10_000,
  })

  // Désactivé dans les réglages : disparaît tout de suite chez l'ami.
  await page.goto('/settings')
  const toggle = page.getByRole('checkbox', { name: /Montrer à mes amis ce que j’écoute/ })
  await expect(toggle).toBeChecked()
  await toggle.uncheck()
  await expect(page.getByText('Ton écoute n’est plus partagée')).toBeVisible()
  await expect(friend.getByRole('article')).toHaveCount(0, { timeout: 10_000 })
  await expect(friend.getByText(title)).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('checkbox', { name: /Montrer à mes amis ce que j’écoute/ })).not.toBeChecked()

  // Rétabli pour les passages suivants.
  await page.getByRole('checkbox', { name: /Montrer à mes amis ce que j’écoute/ }).check()
  await expect(page.getByText('Tes amis voient ce que tu écoutes')).toBeVisible()
  await friendContext.close()
})
