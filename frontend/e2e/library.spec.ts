import { expect, test, type Page } from '@playwright/test'

// Chaque test utilise des requêtes distinctes : la base e2e est partagée entre les tests.
/** Suffixe en lettres seules (le .title() de Python capitalise après un chiffre). */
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

async function login(page: Page) {
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill('e2e')
  await page.getByLabel('Mot de passe').fill('e2e-password-solide')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page).toHaveURL(/\/$/)
}

test('rechercher, télécharger, retrouver dans la bibliothèque', async ({ page, browserName }) => {
  const query = `aurore ${browserName} ${letters()}`
  await login(page)
  await page.goto(`/search?q=${encodeURIComponent(query)}`)

  const results = page.getByRole('listitem')
  await expect(results.first()).toContainText('Audio officiel')
  await expect(page.getByText('Live', { exact: true })).toBeVisible()

  // Menu du premier résultat (audio officiel) → « Télécharger » (toucher la ligne la lirait).

  await page
    .getByRole('button', { name: /^Actions pour / })
    .first()
    .click()

  await page.getByRole('button', { name: 'Télécharger', exact: true }).click()
  await expect(page.getByLabel('Dans la bibliothèque').first()).toBeVisible({ timeout: 15_000 })
  const title = query.replace(/\b\w/g, (c) => c.toUpperCase())
  // Le compte e2e est partagé par les deux navigateurs : on cible notre propre toast.
  await expect(page.getByText(`Ajouté : ${title}`)).toBeVisible()

  await page.goto('/library/tracks')
  await page.getByLabel('Filtrer la bibliothèque').fill(query)
  await expect(page.getByText(title, { exact: true })).toBeVisible()

  // Favori depuis la liste.
  // Sur la ligne de NOTRE morceau (la liste filtrée peut encore afficher d'autres lignes).
  await page
    .getByRole('listitem')
    .filter({ hasText: title })
    .getByRole('button', { name: 'Ajouter aux favoris' })
    .click()
  await page.goto('/library/favorites')
  await expect(page.getByText(title, { exact: true })).toBeVisible()
})

test('créer une playlist et y ajouter un morceau', async ({ page, browserName }) => {
  const query = `crepuscule ${browserName} ${letters()}`
  await login(page)
  await page.goto(`/search?q=${encodeURIComponent(query)}`)
  // Menu du premier résultat (audio officiel) → « Télécharger » (toucher la ligne la lirait).
  await page
    .getByRole('button', { name: /^Actions pour / })
    .first()
    .click()
  await page.getByRole('button', { name: 'Télécharger', exact: true }).click()
  await expect(page.getByLabel('Dans la bibliothèque').first()).toBeVisible({ timeout: 15_000 })

  await page.goto('/library/tracks')
  await page.getByLabel('Filtrer la bibliothèque').fill(query)
  const title = query.replace(/\b\w/g, (c) => c.toUpperCase())
  await page.getByRole('button', { name: `Actions pour ${title}` }).click()
  await page.getByRole('button', { name: 'Ajouter à une playlist' }).click()
  const playlistName = `Soirée ${browserName}`
  await page.getByLabel('Nom de la nouvelle playlist').fill(playlistName)
  await page.getByRole('button', { name: 'Créer' }).click()
  await expect(page.getByText(`Ajouté à « ${playlistName} »`)).toBeVisible()

  await page.goto('/library/playlists')
  // La playlist figure aussi dans la barre latérale : on clique celle de la page.
  await page
    .getByRole('main')
    .getByRole('link', { name: new RegExp(playlistName) })
    .click()
  await expect(page.getByRole('heading', { name: playlistName })).toBeVisible()
  await expect(page.getByText(title, { exact: true })).toBeVisible()

  // Le retrait passe aussi par le menu « … » (seul accès sur mobile, où la croix est masquée).
  await page.getByRole('button', { name: `Actions pour ${title}` }).click()
  await page.getByRole('button', { name: 'Retirer de la playlist' }).click()
  await expect(page.getByRole('button', { name: `Lire ${title}` })).toBeHidden()
})

test('la croix efface tout le champ de recherche', async ({ page }) => {
  await login(page)
  await page.goto('/search?q=quelque%20chose')
  const field = page.getByRole('searchbox')
  await expect(field).toHaveValue('quelque chose')
  await page.getByRole('button', { name: 'Effacer la recherche' }).click()
  await expect(field).toHaveValue('')
  await expect(field).toBeFocused()
  await expect(page).not.toHaveURL(/q=/)
  await expect(page.getByRole('button', { name: 'Effacer la recherche' })).toBeHidden()
})

test('import d’une liste : les lignes introuvables sont signalées', async ({ page, browserName }) => {
  await login(page)
  await page.goto('/import')
  await page
    .getByPlaceholder(/Meryl/)
    .fill(`Artiste - Zenith ${browserName}\nmorceau introuvable ${browserName}`)
  await page.getByRole('button', { name: 'Importer la liste' }).click()
  await expect(page).toHaveURL(/\/downloads$/)
  const unresolved = page.getByRole('listitem').filter({ hasText: `morceau introuvable ${browserName}` })
  await expect(unresolved.getByText('Aucun résultat assez sûr : cherche-le à la main.')).toBeVisible({
    timeout: 15_000,
  })
  const resolved = page
    .getByRole('listitem')
    .filter({ hasText: `Zenith ${browserName}` })
    .first()
  await expect(resolved.getByText(/Terminé/)).toBeVisible({ timeout: 15_000 })
})

test('page artiste : ses titres se lancent même pas encore téléchargés', async ({ page }) => {
  test.setTimeout(60_000)
  await login(page)
  await page.goto('/library/artist/Artiste%20Test')
  await expect(page.getByRole('heading', { name: 'Artiste Test', level: 1 })).toBeVisible()
  const titles = page.getByRole('region', { name: 'Titres populaires' })
  // Les 5 plus populaires d'abord, le reste derrière « Voir tous les titres ».
  await expect(titles.getByRole('button', { name: /^Lire Artiste Test titre / })).toHaveCount(5)
  await titles.getByRole('button', { name: /^Voir tous les titres/ }).click()
  await expect(titles.getByRole('button', { name: /^Lire Artiste Test titre / })).toHaveCount(6)
  await expect(page.getByRole('region', { name: 'Albums' })).toContainText('Artiste Test album')
  await titles.getByRole('button', { name: 'Lire Artiste Test titre 3', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Lecteur' })).toContainText('Artiste Test titre 3', {
    timeout: 30_000,
  })
})

test('page album et mix générés', async ({ page }) => {
  test.setTimeout(60_000)
  await login(page)
  await page.goto('/album/MPREb_fake1')
  await expect(page.getByRole('heading', { name: 'Album Test', level: 1 })).toBeVisible()
  await expect(
    page.getByRole('list', { name: 'Pistes' }).getByRole('button', { name: /^Lire Piste / }),
  ).toHaveCount(5)
  // Mix : l'accueil propose au moins « Tes classiques » ou un mix quotidien dès qu'on a écouté.
  await page.goto('/')
  const shelf = page.getByRole('region', { name: 'Tes mix' })
  const hasMixes = await shelf
    .waitFor({ timeout: 15_000 })
    .then(() => true)
    .catch(() => false)
  if (hasMixes) {
    await shelf.getByRole('link').first().click()
    await expect(page.getByText('Mix', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('list', { name: 'Titres' })).toBeVisible()
  }
})

test('clavier à l’écran sur mobile : la barre d’onglets se masque', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'barre d’onglets mobile uniquement')
  await login(page)
  await page.goto('/search')
  const tabs = page.getByRole('navigation', { name: 'Navigation principale' })
  await expect(tabs).toBeVisible()
  // Playwright ne sait pas faire rétrécir la zone visible comme le clavier d'iOS : on pose
  // directement l'attribut que src/lib/keyboard.ts calcule (logique testée en unitaire).
  await page.evaluate("document.documentElement.dataset.keyboard = ''")
  await expect(tabs).toBeHidden()
  await page.evaluate('delete document.documentElement.dataset.keyboard')
  await expect(tabs).toBeVisible()
})

test('bibliothèque : playlists écoutées récemment en premier, puis les morceaux', async ({
  page,
  browserName,
}) => {
  await login(page)
  const tag = `${browserName} ${letters()}`
  const names = ['Matin', 'Midi', 'Soir'].map((n) => `${n} ${tag}`)
  const ids: number[] = []
  for (const name of names) {
    const created = (await api(page, 'POST', '/api/playlists', { name })) as { id: number }
    ids.push(created.id)
  }
  // Écoute de « Midi », puis de « Matin » ; « Soir » jamais lancée.
  await api(page, 'POST', `/api/playlists/${String(ids[1])}/played`)
  await api(page, 'POST', `/api/playlists/${String(ids[0])}/played`)

  await page.goto('/library/tracks')
  const row = page.getByRole('region', { name: 'Playlists' })
  await expect(row.getByText(names[2] ?? '')).toBeVisible()
  const order = (await row.getByRole('link').allInnerTexts()).filter((text) => text.includes(tag))
  expect(order.map((text) => text.split('\n')[0])).toEqual([names[0], names[1], names[2]])
  await expect(page.getByRole('region', { name: 'Morceaux' }).getByLabel('Trier')).toBeVisible()
})

test('recherche : un nom d’artiste met sa page en tête, et chaque artiste est cliquable', async ({
  page,
}) => {
  await login(page)
  // Nom d'artiste exact : sa carte d'abord, ses sons dessous.
  await page.goto('/search?q=artiste%20test')
  const card = page.getByRole('link', { name: /^Artiste\s*Artiste Test/ })
  await expect(card).toBeVisible()
  await expect(page.getByRole('button', { name: /^Lire / }).first()).toBeVisible()
  await card.click()
  await expect(page).toHaveURL(/\/library\/artist\/Artiste%20Test$/)

  // Un titre : pas de carte, les sons d'abord ; le nom de l'artiste d'un son mène à sa page.
  await page.goto('/search?q=montoya')
  await expect(page.getByRole('button', { name: 'Lire Montoya', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Artiste\s*Artiste Test/ })).toHaveCount(0)
  await page.getByRole('link', { name: 'Artiste Test', exact: true }).first().click()
  await expect(page).toHaveURL(/\/library\/artist\/Artiste%20Test$/)
})

test('recherche : les sons lancés et artistes ouverts restent dans les récents, qu’on peut effacer', async ({
  page,
  browserName,
}) => {
  await login(page)
  const query = `recent ${browserName} ${letters()}`
  // Les résultats factices mettent une majuscule à chaque mot.
  const title = query.replace(/\b\w/g, (c) => c.toUpperCase())
  await page.goto(`/search?q=${encodeURIComponent(query)}`)
  await page.getByRole('button', { name: `Lire ${title}`, exact: true }).click()
  // Artiste ouvert depuis sa carte.
  await page.getByRole('searchbox').fill('artiste test')
  await page.getByRole('link', { name: /^Artiste\s*Artiste Test/ }).click()
  await expect(page).toHaveURL(/\/library\/artist\//)

  await page.goto('/search')
  const recents = page.getByRole('region', { name: 'Récents' })
  await expect(recents).toBeVisible()
  // Le plus récent en tête : l'artiste, puis le son.
  await expect(recents.getByRole('link', { name: /Artiste Test/ }).first()).toBeVisible()
  await expect(recents.getByRole('button', { name: `Lire ${title}`, exact: true })).toBeVisible()
  await page.screenshot({ path: `test-results/recents-${browserName}.png` })

  await recents.getByRole('button', { name: 'Effacer' }).click()
  await expect(page.getByRole('region', { name: 'Récents' })).toHaveCount(0)
  await expect(page.getByText('Cherche un morceau')).toBeVisible()
})
