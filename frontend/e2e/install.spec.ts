import { expect, test } from '@playwright/test'

// Bulle « écran d'accueil » (D-073) : partout ailleurs elle est fermée d'avance (playwright.config).
test.use({ storageState: { cookies: [], origins: [] } })

test('bulle d’installation : téléphone seulement, fermée pour de bon', async ({ page, browserName }) => {
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill('e2e')
  await page.getByLabel('Mot de passe').fill('e2e-password-solide')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page.locator('#main')).toBeVisible()

  const hint = page.getByRole('complementary', { name: 'Mets musX sur ton écran d’accueil' })
  if (browserName === 'chromium') {
    // Ordinateur : rien à installer sur un écran d'accueil.
    await page.waitForTimeout(500)
    await expect(hint).toHaveCount(0)
    return
  }
  await expect(hint).toBeVisible()
  await expect(hint.getByText('Partager')).toBeVisible()
  await hint.getByRole('button', { name: 'Ne plus afficher' }).click()
  await expect(hint).toHaveCount(0)
  await page.reload()
  await expect(page.locator('#main')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(hint).toHaveCount(0)
})
