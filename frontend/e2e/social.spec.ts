import { expect, test, type Page } from '@playwright/test'

/** Profil et playlists collaboratives (D-036). La base e2e est partagée entre les tests. */
const letters = () =>
  Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')

async function login(page: Page, username = 'e2e') {
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill(username)
  await page.getByLabel('Mot de passe').fill('e2e-password-solide')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page).toHaveURL(/\/$/)
}

test('changer de pseudo, puis se connecter avec le nouveau', async ({ page, browserName }) => {
  const before = `profil-${browserName === 'webkit' ? 'webkit' : 'chromium'}`
  const after = `${before}-${letters()}`
  await login(page, before)
  await page.goto('/settings')
  const field = page.getByLabel(/^Pseudo/)
  await field.fill('e2e')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Ce pseudo est déjà pris')).toBeVisible()
  await field.fill(after)
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText(`Pseudo changé : ${after}`)).toBeVisible()
  await page.context().clearCookies()
  await login(page, after)
})

test('inviter un ami dans une playlist, il la voit et peut la quitter', async ({
  page,
  browser,
  browserName,
}) => {
  // Comptes propres à chaque navigateur : PC et iPhone tournent en parallèle.
  const owner = `social-${browserName === 'webkit' ? 'webkit' : 'chromium'}`
  const ami = `ami-${owner}`
  test.setTimeout(90_000)
  const name = `Soirée ${letters()}`
  const friendContext = await browser.newContext()
  const friend = await friendContext.newPage()
  await login(page, owner)
  // Amis d'abord (inviter est réservé aux amis) : demande depuis la page Amis, acceptée en face.
  await page.goto('/friends')
  const amiRow = page.getByRole('listitem').filter({ hasText: ami })
  if (
    (await page
      .getByRole('region', { name: /^Mes amis/ })
      .getByText(ami)
      .count()) === 0
  ) {
    await page.getByLabel('Pseudo de l’ami à ajouter').fill(ami)
    await page.getByRole('button', { name: 'Ajouter', exact: true }).first().click()
    await expect(page.getByText(`Demande envoyée à ${ami}`)).toBeVisible()
    await login(friend, ami)
    await friend.goto('/friends')
    await friend.getByRole('button', { name: 'Accepter' }).first().click()
    await expect(friend.getByRole('region', { name: /^Mes amis/ }).getByText(owner)).toBeVisible()
  } else {
    await login(friend, ami)
  }
  await expect(amiRow.first()).toBeVisible()
  await page.goto('/library/playlists')
  await page
    .getByRole('button', { name: /Nouvelle playlist/ })
    .first()
    .click()
  const dialog = page.getByRole('dialog', { name: 'Nouvelle playlist' })
  await dialog.getByLabel('Nom de la playlist').fill(name)
  await dialog.getByRole('button', { name: 'Créer' }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  await page.getByRole('button', { name: 'Partager la playlist' }).click()
  const row = page.getByRole('listitem').filter({ hasText: ami })
  await row.getByRole('button', { name: 'Inviter' }).click()
  await expect(row.getByText('Invité')).toBeVisible()

  await friend.goto('/library/playlists')
  // La barre latérale (cachée sur mobile) la liste aussi : on prend celle qu'on voit.
  await friend.getByText(name, { exact: true }).filter({ visible: true }).first().click()
  await expect(friend.getByText(new RegExp(`^Par ${owner} ·`))).toBeVisible()
  // Réservé au créateur : pas de renommer ni de supprimer chez l'invité.
  await expect(friend.getByRole('button', { name: 'Renommer' })).toHaveCount(0)
  await friend.getByRole('button', { name: 'Participants' }).click()
  await friend.getByRole('button', { name: 'Quitter la playlist' }).click()
  await expect(friend).toHaveURL(/\/library\/playlists$/)
  await expect(friend.getByText(name, { exact: true })).toHaveCount(0)
})
