import { expect, test, type Page } from '@playwright/test'

/** Hors ligne (D-046) : une playlist téléchargée s'écoute sans connexion (app compilée). */
const letters = () =>
  Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')

async function api(page: Page, method: string, path: string, data?: unknown): Promise<unknown> {
  const cookies = await page.context().cookies()
  const csrf = cookies.find((c) => c.name.endsWith('musix_csrf'))?.value ?? ''
  const response = await page.request.fetch(path, {
    method,
    headers: { 'X-CSRF-Token': csrf },
    ...(data === undefined ? {} : { data }),
  })
  expect(response.ok(), `${method} ${path}`).toBe(true)
  return response.status() === 204 ? null : response.json()
}

async function position(page: Page): Promise<number> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('musix-player')
    return raw ? (JSON.parse(raw) as { state: { position: number } }).state.position : 0
  })
}

test('une playlist téléchargée se lit sans connexion', async ({ page, context }) => {
  test.setTimeout(120_000)
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill('e2e')
  await page.getByLabel('Mot de passe').fill('e2e-password-solide')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page).toHaveURL(/\/$/)
  // Le service worker doit contrôler la page avant tout.
  // (code de page en chaîne : les tests e2e n'ont pas les types du DOM)
  await page.evaluate('navigator.serviceWorker.ready.then(() => true)')
  await page.reload()
  await expect.poll(() => page.evaluate('navigator.serviceWorker.controller !== null')).toBe(true)

  // Deux morceaux (téléchargeur factice) dans une nouvelle playlist.
  const prefix = `horsligne ${letters()}`
  const ids: number[] = []
  for (const n of [1, 2]) {
    const results = (await api(
      page,
      'GET',
      `/api/search?q=${encodeURIComponent(`${prefix} ${String(n)}`)}`,
    )) as {
      youtube_id: string
    }[]
    const job = (await api(page, 'POST', '/api/downloads', { youtube_id: results[0]?.youtube_id })) as {
      id: number
    }
    await expect
      .poll(
        async () => {
          const jobs = (await api(page, 'GET', '/api/downloads')) as {
            id: number
            status: string
            track_id: number
          }[]
          const found = jobs.find((j) => j.id === job.id)
          if (found?.status === 'done') ids.push(found.track_id)
          return found?.status
        },
        { timeout: 30_000 },
      )
      .toBe('done')
  }
  const name = `Métro ${letters()}`
  const playlist = (await api(page, 'POST', '/api/playlists', { name })) as { id: number }
  await api(page, 'POST', `/api/playlists/${String(playlist.id)}/items`, { track_ids: ids })

  await page.goto(`/playlists/${String(playlist.id)}`)
  await page.getByRole('button', { name: 'Télécharger' }).click()
  // Pendant le téléchargement, la progression s'affiche (jamais « Hors ligne » trop tôt).
  await expect(page.getByRole('status').filter({ hasText: 'Téléchargement' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Hors ligne' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('est disponible hors ligne')).toBeVisible()

  // Plus de réseau : l'app s'ouvre, la playlist s'affiche et se lit.
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('Hors connexion')).toBeVisible()
  await expect(page.getByRole('heading', { name })).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Tout lire' }).click()
  await expect.poll(() => position(page), { timeout: 15_000 }).toBeGreaterThan(1)
  await context.setOffline(false)

  // Retirer le téléchargement demande confirmation : « Annuler » ne touche à rien.
  await page.getByRole('button', { name: 'Hors ligne' }).click()
  const dialog = page.getByRole('dialog', { name: 'Supprimer le téléchargement ?' })
  await dialog.getByRole('button', { name: 'Annuler' }).click()
  await expect(page.getByRole('button', { name: 'Hors ligne' })).toBeVisible()
  await page.getByRole('button', { name: 'Hors ligne' }).click()
  await dialog.getByRole('button', { name: 'Supprimer de l’appareil' }).click()
  await expect(page.getByRole('button', { name: 'Télécharger' })).toBeVisible()
})
