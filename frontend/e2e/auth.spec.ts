import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from '@playwright/test'

const USER = 'e2e'
const PASSWORD = 'e2e-password-solide'

test('une page protégée renvoie vers la connexion', async ({ page }) => {
  await page.goto('/library')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: 'musX' })).toBeVisible()
})

test('mauvais mot de passe : message d’erreur, pas de session', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill(USER)
  await page.getByLabel('Mot de passe').fill('pas-le-bon')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page.getByRole('alert')).toHaveText('Identifiants invalides')
  await expect(page).toHaveURL(/\/login$/)
})

test('connexion, navigation puis déconnexion', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill(USER)
  await page.getByLabel('Mot de passe').fill(PASSWORD)
  await page.getByRole('button', { name: 'Se connecter' }).click()

  await expect(page.getByRole('heading', { name: 'Ma musique' })).toBeVisible()
  // Salutation selon l'heure (Bonjour, Bon après-midi, Bonsoir, Bonne nuit).
  await expect(
    page.getByText(new RegExp(`(Bonjour|Bon après-midi|Bonsoir|Bonne nuit) ${USER}`)),
  ).toBeVisible()

  const nav = page.getByRole('navigation', { name: 'Navigation principale' }).filter({ visible: true })
  await nav.getByRole('link', { name: 'Bibliothèque' }).click()
  await expect(page.getByRole('heading', { name: 'Bibliothèque', level: 1 })).toBeVisible()

  // La session survit à un rechargement.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Bibliothèque', level: 1 })).toBeVisible()

  // Déconnexion : dans le menu de compte (barre latérale sur PC, en-tête sur mobile).
  await page
    .getByRole('button', { name: `Compte ${USER}` })
    .filter({ visible: true })
    .click()
  await page.getByRole('menuitem', { name: 'Déconnexion' }).click()
  await expect(page).toHaveURL(/\/login$/)
})

test('invitation : créer son compte, puis changer de mot de passe dans les réglages', async ({
  page,
  browserName,
}) => {
  const suffix = browserName === 'webkit' ? 'webkit' : 'chromium'
  const link = readFileSync(join(process.env.E2E_INVITES_DIR ?? '', `${suffix}.txt`), 'utf8').trim()
  const { hash } = new URL(link)
  await page.goto(`/invite${hash}`)
  await expect(page.getByText(/^Invitation pour i•+@example\.com$/)).toBeVisible()

  const username = `invite-${suffix}`
  const password = 'invitation-mot-de-passe'
  await page.getByLabel('Pseudo').fill(username)
  await page.getByLabel('Mot de passe', { exact: true }).fill(password)
  await page.getByLabel('Confirmer le mot de passe').fill(password)
  await page.getByRole('button', { name: 'Créer mon compte' }).click()
  await expect(page.getByRole('heading', { name: 'Ma musique' })).toBeVisible()

  await page.goto('/settings')
  await page.getByLabel('Mot de passe actuel').fill(password)
  await page.getByLabel('Nouveau mot de passe').fill('un-autre-mot-de-passe')
  await page.getByLabel('Confirmer le nouveau').fill('un-autre-mot-de-passe')
  await page.getByRole('button', { name: 'Changer le mot de passe' }).click()
  await expect(page.getByText('Mot de passe changé', { exact: false })).toBeVisible()

  // Le lien ne sert qu'une fois.
  await page.goto(`/invite${hash}`)
  await expect(page.getByRole('alert')).toContainText('invalide, expiré ou a déjà servi')
})

test('œil du mot de passe : affiche puis masque ce qu’on écrit', async ({ page }) => {
  await page.goto('/login')
  const field = page.getByLabel('Mot de passe')
  await field.fill('secret')
  await expect(field).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Afficher la saisie' }).click()
  await expect(field).toHaveAttribute('type', 'text')
  await expect(field).toHaveValue('secret')
  await page.getByRole('button', { name: 'Masquer la saisie' }).click()
  await expect(field).toHaveAttribute('type', 'password')
})
