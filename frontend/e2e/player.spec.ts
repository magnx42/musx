import { expect, test, type Page } from '@playwright/test'

async function login(page: Page) {
  await page.goto('/login')
  await page.getByLabel('Identifiant').fill('e2e')
  await page.getByLabel('Mot de passe').fill('e2e-password-solide')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page).toHaveURL(/\/$/)
}

/** Télécharge `count` morceaux factices (12 s chacun) et renvoie leurs titres. */
async function seed(page: Page, prefix: string, count: number): Promise<string[]> {
  const titles: string[] = []
  for (let i = 1; i <= count; i++) {
    const query = `${prefix} ${String(i)}`
    await page.goto(`/search?q=${encodeURIComponent(query)}`)
    // Menu du premier résultat (audio officiel) → « Télécharger » (toucher la ligne la lirait).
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

function bar(page: Page) {
  return page.getByRole('region', { name: 'Lecteur' })
}

/** Commandes complètes (précédent, curseur) : barre du bas sur desktop, plein écran sur mobile. */
async function controls(page: Page, isMobile: boolean) {
  if (!isMobile) return bar(page)
  await bar(page)
    .getByRole('button', { name: /^Ouvrir le lecteur : / })
    .click()
  return page.getByRole('dialog', { name: 'Lecteur' })
}

async function position(page: Page): Promise<number> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('musix-player')
    return raw ? (JSON.parse(raw) as { state: { position: number } }).state.position : 0
  })
}

/** Ouvre la bibliothèque filtrée et lance précisément `title` (attend que le filtre soit appliqué). */
async function playTrack(page: Page, filter: string, title: string) {
  await page.goto('/library/tracks?sort=title')
  await page.getByLabel('Filtrer la bibliothèque').fill(filter)
  await page.getByRole('button', { name: `Lire ${title}`, exact: true }).click({ timeout: 15_000 })
}

/** Mot unique par test : la base e2e est partagée par des tests qui tournent en parallèle. */
const unique = () =>
  Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')

test('un clic lance la lecture, la position avance', async ({ page, browserName }) => {
  await login(page)
  const prefix = `lecture ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect(bar(page)).toContainText(title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(1)
})

for (const mode of ['Crossfade', 'Gapless'] as const) {
  test(`enchaînement automatique en ${mode}, sur toute la file`, async ({ page, browserName }) => {
    test.setTimeout(120_000)
    // Chaque transition doit être armée d'avance : un morceau qui arrive à sa fin sans transition
    // prévue est signalé au journal (avant : une file de 3 morceaux s'arrêtait après le 2e).
    const unarmed: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/api/client-log') && request.postData()?.includes('sans transition'))
        unarmed.push(request.postData() ?? '')
    })
    await login(page)
    const prefix = `${mode.toLowerCase()} ${browserName} ${unique()}`
    const titles = await seed(page, prefix, 3)
    await page.goto('/settings')
    await page.getByRole('radio', { name: new RegExp(mode) }).check()
    if (mode === 'Crossfade') await page.getByLabel('Durée du crossfade').fill('2')
    await playTrack(page, prefix, titles[0] ?? '')
    // Le morceau en cours (la barre contient aussi, masqués, ses voisins pour le glissement).
    const playing = (title: string) => bar(page).getByRole('button', { name: `Ouvrir le lecteur : ${title}` })
    await expect(playing(titles[0] ?? '')).toBeVisible()
    // Morceaux de 12 s : les suivants doivent prendre la main seuls, sans clic.
    await expect(playing(titles[1] ?? '')).toBeVisible({ timeout: 25_000 })
    await expect(playing(titles[2] ?? '')).toBeVisible({ timeout: 25_000 })
    await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
    expect(unarmed).toEqual([])
  })
}

test('Espace met en pause et relance (desktop)', async ({ page, browserName, isMobile }) => {
  test.skip(isMobile, 'raccourcis clavier : desktop uniquement')
  await login(page)
  const prefix = `clavier ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
  await page.locator('main h1').first().click()
  await page.keyboard.press('Space')
  await expect(bar(page).getByRole('button', { name: 'Lecture' })).toBeVisible()
  const paused = await position(page)
  await page.waitForTimeout(1200)
  expect(await position(page)).toBeCloseTo(paused, 0)
  await page.keyboard.press('Space')
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
})

test('« précédent » revient au morceau joué avant, même si la file a changé', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.setTimeout(90_000)
  await login(page)
  const prefix = `historique ${browserName} ${unique()}`
  const [first, , third] = await seed(page, prefix, 3)
  // On écoute le 3e, puis on lance le 1er depuis la liste : la file est remplacée et le 1er
  // n'a plus de voisin avant lui. « Précédent » doit ramener au 3e, réellement écouté.
  await playTrack(page, prefix, third)
  await expect(bar(page)).toContainText(third)
  await playTrack(page, prefix, first)
  await expect(bar(page)).toContainText(first)
  const ui = await controls(page, isMobile)
  await ui.getByRole('button', { name: 'Précédent' }).click()
  await expect(ui).toContainText(third)
})

test('après un déplacement du curseur, le temps affiché repart', async ({ page, browserName, isMobile }) => {
  await login(page)
  const prefix = `barre ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
  const seekBar = (await controls(page, isMobile)).getByRole('slider', {
    name: 'Position dans le morceau',
  })
  await seekBar.fill('5') // input + change, comme au relâchement du doigt
  // La position (donc le temps affiché et la barre) continue d'avancer au-delà de 5 s.
  await expect.poll(async () => Number(await seekBar.inputValue()), { timeout: 5_000 }).toBeGreaterThan(5.5)
})

test('appui long (ou clic droit) sur un morceau : menu d’actions, sans lancer la lecture', async ({
  page,
  browserName,
  isMobile,
}) => {
  await login(page)
  const prefix = `menu ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await page.goto('/library/tracks?sort=title')
  await page.getByLabel('Filtrer la bibliothèque').fill(prefix)
  const row = page.getByRole('button', { name: `Lire ${title}`, exact: true })
  await expect(row).toBeVisible({ timeout: 15_000 })
  if (isMobile) {
    // Appui long tactile : pointerdown maintenu 0,6 s, puis relâché sur place.
    await row.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 20, clientY: 20 })
    await page.waitForTimeout(600)
    await row.dispatchEvent('pointerup', { pointerType: 'touch', clientX: 20, clientY: 20 })
    await row.dispatchEvent('click')
  } else {
    await row.click({ button: 'right' })
  }
  await expect(page.getByRole('button', { name: 'Lire ensuite' })).toBeVisible()
  // Rien ne s'est lancé : la barre de lecture n'affiche pas ce morceau.
  await expect(bar(page)).not.toContainText(title)
})

test('depuis l’accueil, le bouton qui a lancé un morceau le met aussi en pause', async ({
  page,
  browserName,
}) => {
  await login(page)
  const prefix = `accueil ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await page.goto('/')
  // Grille « Ajoutés récemment » : le morceau le plus récent est le nôtre.
  const card = page
    .getByRole('region', { name: 'Ajoutés récemment' })
    .getByRole('button', { name: `Lire ${title}` })
  await card.click()
  await expect(bar(page)).toContainText(title)
  // Lancé sans contexte : la radio télécharge d'avance des suggestions (YouTube Music, ici
  // factices) et les met dans la file une fois prêtes.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const raw = localStorage.getItem('musix-player')
          const queue = raw
            ? (JSON.parse(raw) as { state: { queue: { track: { title: string } }[] } }).state.queue
            : []
          return queue.filter((item) => item.track.title.startsWith('Suggestion')).length
        }),
      { timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(2)
  const pause = page
    .getByRole('region', { name: 'Ajoutés récemment' })
    .getByRole('button', { name: `Mettre en pause ${title}` })
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
  await pause.click() // même bouton : met en pause
  await expect(bar(page).getByRole('button', { name: 'Lecture' })).toBeVisible()
  await card.click() // et relance (le libellé redevient « Lire … »)
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
})

test('« Lancer la radio » du menu : le son en cours continue, des sons similaires le suivent', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000)
  await login(page)
  const prefix = `radiomenu ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect(bar(page)).toContainText(title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(1.5)
  const before = await position(page)
  await page
    .getByRole('button', { name: `Actions pour ${title}` })
    .first()
    .click()
  await page.getByRole('button', { name: 'Lancer la radio' }).click()
  await expect(page.getByText(`Radio de « ${title} »`)).toBeVisible()
  // Le morceau ne redémarre pas : la position continue d'avancer depuis là où elle était.
  expect(await position(page)).toBeGreaterThanOrEqual(before - 0.5)
  // La radio part de ce morceau, et ses suggestions (factices) arrivent dans la file.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const radio = JSON.parse(localStorage.getItem('musix-radio') ?? '{}') as {
            state?: { context?: string | null }
          }
          const player = JSON.parse(localStorage.getItem('musix-player') ?? '{}') as {
            state?: { queue?: { track: { title: string } }[] }
          }
          const suggestions = (player.state?.queue ?? []).filter((i) =>
            i.track.title.startsWith('Suggestion'),
          )
          return [radio.state?.context?.startsWith('radio:') ?? false, suggestions.length >= 2]
        }),
      { timeout: 30_000 },
    )
    .toEqual([true, true])
  await expect(bar(page)).toContainText(title)
})

test('menu rouvert après un sous-écran abandonné : toutes les actions reviennent', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.skip(isMobile, 'clic droit : PC')
  await login(page)
  const prefix = `sousmenu ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await page.goto('/library/tracks?sort=title')
  await page.getByLabel('Filtrer la bibliothèque').fill(prefix)
  const row = page.getByRole('button', { name: `Lire ${title}`, exact: true })
  await row.click({ button: 'right' })
  await page.getByRole('button', { name: 'Ajouter à une playlist' }).click()
  await expect(page.getByLabel('Nom de la nouvelle playlist')).toBeVisible()
  await page.keyboard.press('Escape') // abandon
  await expect(page.getByLabel('Nom de la nouvelle playlist')).toBeHidden()
  await row.click({ button: 'right' })
  await expect(page.getByRole('button', { name: 'Lire ensuite' })).toBeVisible()
})

test('radio dans la file : toutes les suggestions, × retire, toucher joue', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.setTimeout(120_000)
  await login(page)
  const prefix = `radiofile ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await page.goto('/')
  await page
    .getByRole('region', { name: 'Ajoutés récemment' })
    .getByRole('button', { name: `Lire ${title}` })
    .click()
  await expect(bar(page)).toContainText(title)
  // PC : panneau « En lecture » ; mobile : plein écran, onglet File d'attente.
  if (isMobile) {
    const ui = await controls(page, isMobile)
    await ui.getByRole('button', { name: 'File d’attente' }).click()
  }
  const radio = page.getByRole('region', { name: 'Radio' }).filter({ visible: true }).first()
  // Toute la radio est listée (11 suggestions factices, sans la version live).
  await expect(radio.getByRole('button', { name: /^Lire Suggestion/ })).not.toHaveCount(0, {
    timeout: 20_000,
  })
  await expect(radio.getByText('Suggestion 2 (Live)')).toHaveCount(0)
  // Retirer une suggestion lointaine.
  await radio.getByRole('button', { name: 'Retirer Suggestion 10 de la radio' }).click()
  await expect(radio.getByText('Suggestion 10', { exact: true })).toHaveCount(0)
  // Toucher une suggestion lointaine (hors des 3 prochaines) : elle se télécharge et joue.
  await radio.getByRole('button', { name: 'Lire Suggestion 9' }).click()
  await expect(bar(page)).toContainText('Suggestion 9', { timeout: 30_000 })
})

test('recherche : toucher un résultat le télécharge puis le lance', async ({ page, browserName }) => {
  await login(page)
  const query = `direct ${browserName} ${unique()}`
  await page.goto(`/search?q=${encodeURIComponent(query)}`)
  const title = query.replace(/\b\w/g, (c) => c.toUpperCase())
  await page.getByRole('button', { name: `Lire ${title}`, exact: true }).click()
  await expect(bar(page)).toContainText(title, { timeout: 30_000 })
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
})

test('accueil : les recommandations se lancent comme si elles étaient téléchargées', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000)
  await login(page)
  const prefix = `reco ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
  await page.goto('/')
  const recos = page.getByRole('region', { name: 'Recommandé pour toi' })
  const first = recos.getByRole('button', { name: /^Lire Suggestion/ }).first()
  await expect(first).toBeVisible({ timeout: 20_000 })
  const label = (await first.getAttribute('aria-label')) ?? ''
  await first.click()
  await expect(bar(page)).toContainText(label.replace(/^Lire /, ''), { timeout: 30_000 })
})

test('« Découvrir » lance un son recommandé au hasard', async ({ page, browserName }) => {
  test.setTimeout(90_000)
  await login(page)
  const prefix = `decouverte ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Recommandé pour toi' })).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Découvrir' }).click()
  await expect(bar(page)).toContainText('Suggestion', { timeout: 30_000 })
})

test('panneau karaoké : s’ouvre et dit si l’instrumental est disponible', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.setTimeout(60_000)
  await login(page)
  const prefix = `karaoke ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  const player = await controls(page, isMobile)
  if (isMobile) {
    await player.getByRole('button', { name: 'Karaoké' }).click()
  } else {
    await bar(page).getByRole('button', { name: 'Ouvrir le lecteur', exact: true }).click()
    await page.getByRole('dialog', { name: 'Lecteur' }).getByRole('button', { name: 'Karaoké' }).click()
  }
  // Tests : analyse désactivée → le karaoké l'annonce au lieu de rester bloqué.
  await expect(
    page.getByText(/Instrumental indisponible|Préparation de l’instrumental/).filter({ visible: true }),
  ).toBeVisible({ timeout: 10_000 })
})

test('fin de playlist : la musique continue avec des sons du même style', async ({ page, browserName }) => {
  test.setTimeout(120_000)
  await login(page)
  const prefix = `suite ${browserName} ${unique()}`
  const titles = await seed(page, prefix, 2)
  // Playlist de ces deux morceaux (12 s chacun), lancée depuis sa page.
  const cookies = await page.context().cookies()
  const csrf = cookies.find((c) => c.name.endsWith('musix_csrf'))?.value ?? ''
  const headers = { 'X-CSRF-Token': csrf }
  const tracks = (await (await page.request.get(`/api/tracks?q=${encodeURIComponent(prefix)}`)).json()) as {
    items: { id: number; title: string }[]
  }
  const ids = titles.map((t) => tracks.items.find((i) => i.title === t)?.id)
  const playlist = (await (
    await page.request.post('/api/playlists', { headers, data: { name: `Suite ${unique()}` } })
  ).json()) as { id: number }
  await page.request.post(`/api/playlists/${String(playlist.id)}/items`, {
    headers,
    data: { track_ids: ids },
  })
  await page.goto(`/playlists/${String(playlist.id)}`)
  await page.getByRole('button', { name: 'Tout lire' }).click()
  await expect(bar(page)).toContainText(titles[0] ?? '')
  // La suite se prépare dès l'avant-dernier morceau, puis l'automix enchaîne dessus.
  await expect(bar(page)).toContainText('Suggestion', { timeout: 90_000 })
})

test('clic droit / appui long sur un morceau de la file : son menu, sans le lancer', async ({
  page,
  browserName,
  isMobile,
}) => {
  await login(page)
  const prefix = `filemenu ${browserName} ${unique()}`
  const titles = await seed(page, prefix, 2)
  await page.goto('/library/tracks?sort=title')
  await page.getByLabel('Filtrer la bibliothèque').fill(prefix)
  await page.getByRole('button', { name: `Lire ${titles[0] ?? ''}`, exact: true }).click()
  await expect(bar(page)).toContainText(titles[0] ?? '')
  // PC : panneau « En lecture » ; mobile : plein écran, onglet File d'attente.
  if (isMobile) {
    const ui = await controls(page, isMobile)
    await ui.getByRole('button', { name: 'File d’attente' }).click()
  }
  const row = page
    .getByRole('button', { name: new RegExp(`^${titles[1] ?? ''}`) })
    .filter({ visible: true })
    .first()
  await expect(row).toBeVisible({ timeout: 15_000 })
  if (isMobile) {
    await row.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 20, clientY: 20 })
    await page.waitForTimeout(600)
    await row.dispatchEvent('pointerup', { pointerType: 'touch', clientX: 20, clientY: 20 })
    await row.dispatchEvent('click')
  } else {
    await row.click({ button: 'right' })
  }
  await expect(page.getByRole('button', { name: 'Lire ensuite' })).toBeVisible()
  await expect(bar(page)).toContainText(titles[0] ?? '')
})

/** Garde la trace des éléments <audio> du moteur (ils ne sont pas dans le DOM). */
const TRACK_AUDIO = `
  window.__audios = new Set()
  const play = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (...args) {
    window.__audios.add(this)
    return play.apply(this, args)
  }
`
/** Élément du morceau qui joue (pas le silence de déverrouillage, adresse blob:). */
const PLAYING_AUDIO = `[...window.__audios].find((a) => !a.paused && a.src && !a.src.startsWith('blob:'))`

test('pause imposée par le système (appel, voiture) : le lecteur le montre, puis repart avec lui', async ({
  page,
  browserName,
}) => {
  await page.addInitScript(TRACK_AUDIO)
  await login(page)
  const prefix = `systeme ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
  await expect(bar(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

  // iOS met l'élément en pause (interruption) : l'app ne doit plus se croire en lecture, sinon
  // le bouton de la voiture enverrait « pause » au lieu de « lecture ».
  expect(
    await page.evaluate(
      `(() => { const a = ${PLAYING_AUDIO}; window.__paused = a; a?.pause(); return Boolean(a) })()`,
    ),
  ).toBe(true)
  await expect(bar(page).getByRole('button', { name: 'Lecture', exact: true })).toBeVisible()

  // Fin d'interruption : le système relance l'élément, l'app suit.
  // Le même élément que celui mis en pause (pas une recherche qui pourrait ne rien trouver).
  expect(await page.evaluate(`window.__paused.play().then(() => true)`)).toBe(true)
  await expect(bar(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  const before = await position(page)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(before + 0.5)
})

test('contexte audio interrompu : la lecture repart seule', async ({ page, browserName }) => {
  await login(page)
  const prefix = `interruption ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
  await page.evaluate(`window.__musix.player.audioContext.suspend()`)
  await expect
    .poll(() => page.evaluate(`window.__musix.player.audioContext.state`), { timeout: 5_000 })
    .toBe('running')
  await expect(bar(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
})

test('lecteur plein écran : appui long ou clic droit sur la pochette ouvre le menu du morceau', async ({
  page,
  browserName,
  isMobile,
}) => {
  await login(page)
  const prefix = `pleinecran ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await bar(page)
    .getByRole('button', { name: `Ouvrir le lecteur : ${title}` })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Lecteur' })
  // `first()` : une fois ouvert, le menu répète le titre du morceau.
  const heading = dialog.getByRole('heading', { name: title }).first()
  await expect(heading).toBeVisible()
  if (isMobile) {
    // Appui long tactile sur le titre : le doigt reste posé jusqu'à l'ouverture du menu (sous
    // une machine chargée, le minuteur de 0,45 s peut prendre du retard), puis se relève.
    await heading.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 40, clientY: 40 })
    await expect(page.getByRole('button', { name: 'Lire ensuite', exact: true })).toBeVisible()
    await heading.dispatchEvent('pointerup', { pointerType: 'touch', clientX: 40, clientY: 40 })
  } else {
    await heading.click({ button: 'right' })
  }
  await expect(page.getByRole('button', { name: 'Lire ensuite', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ajouter à une playlist' })).toBeVisible()
  // Toujours le même morceau : l'appui n'a ni glissé ni fermé le lecteur.
  await expect(heading).toBeVisible()
})

test('lecteur réduit : appui long ou clic droit ouvre le menu du morceau, sans ouvrir le lecteur', async ({
  page,
  browserName,
  isMobile,
}) => {
  await login(page)
  const prefix = `pilule ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  const chip = bar(page).getByRole('button', { name: `Ouvrir le lecteur : ${title}` })
  await expect(chip).toBeVisible()
  if (isMobile) {
    // Appui long tactile maintenu jusqu'à l'ouverture du menu, relâché sur place ; le clic qui
    // suit est avalé (il n'ouvre pas le grand lecteur).
    await chip.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 40, clientY: 40 })
    await expect(page.getByRole('button', { name: 'Lire ensuite', exact: true })).toBeVisible()
    await chip.dispatchEvent('pointerup', { pointerType: 'touch', clientX: 40, clientY: 40 })
    await chip.dispatchEvent('click')
  } else {
    await chip.click({ button: 'right' })
  }
  await expect(page.getByRole('button', { name: 'Lire ensuite', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Lecteur' })).toHaveCount(0)
})

test('appel terminé : la musique reprend seule (pas après un simple débranchement)', async ({
  page,
  browserName,
}) => {
  await page.addInitScript(TRACK_AUDIO)
  await login(page)
  const prefix = `appel ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
  // Début d'appel : iOS met le morceau en pause.
  await page.evaluate(`${PLAYING_AUDIO}?.pause()`)
  await expect(bar(page).getByRole('button', { name: 'Lecture', exact: true })).toBeVisible()
  // Sans fin d'interruption (casque débranché, par exemple), la pause reste.
  await page.waitForTimeout(2500)
  await expect(bar(page).getByRole('button', { name: 'Lecture', exact: true })).toBeVisible()
  // Fin d'appel : iOS interrompt puis rend le contexte audio ; la musique repart d'elle-même.
  await page.evaluate(
    `(async () => { const c = window.__musix.player.audioContext; await c.suspend(); await c.resume() })()`,
  )
  await expect(bar(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  const before = await position(page)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(before + 0.5)
})

test('contexte audio bloqué après une interruption : « lecture » le reconstruit, avec le son', async ({
  page,
  browserName,
}) => {
  await login(page)
  const prefix = `bloque ${browserName} ${unique()}`
  const [title] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(1)
  // iOS ne relance plus ce contexte : resume() ne répond jamais.
  await page.evaluate(
    `(() => { const c = window.__musix.player.audioContext; window.__stuck = c; c.resume = () => new Promise(() => {}); return c.suspend() })()`,
  )
  await expect(bar(page).getByRole('button', { name: 'Lecture', exact: true })).toBeVisible()
  const paused = await position(page)
  await bar(page).getByRole('button', { name: 'Lecture', exact: true }).click()
  await expect(bar(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  // Nouveau contexte, qui tourne, et le morceau repart d'où il était.
  expect(await page.evaluate(`window.__musix.player.audioContext !== window.__stuck`)).toBe(true)
  await expect
    .poll(() => page.evaluate(`window.__musix.player.audioContext.state`), { timeout: 5_000 })
    .toBe('running')
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(paused + 0.5)
  expect(paused).toBeGreaterThan(0.5)
})

/** Le prochain play() d'un vrai morceau est refusé comme le fait iOS hors geste. */
const REFUSE_NEXT_PLAY = `
  const realPlay = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (...args) {
    // Drapeau en sessionStorage : il survit aux changements de page du test.
    if (sessionStorage.getItem('e2e-refuse-play') === '1' && this.src && !this.src.startsWith('blob:')) {
      sessionStorage.removeItem('e2e-refuse-play')
      return Promise.reject(new DOMException('The request is not allowed by the user agent', 'NotAllowedError'))
    }
    return realPlay.apply(this, args)
  }
`

test('lecture refusée par iOS : le morceau reste prêt en pause, un toucher le lance', async ({
  page,
  browserName,
}) => {
  await page.addInitScript(REFUSE_NEXT_PLAY)
  await login(page)
  const prefix = `refus ${browserName} ${unique()}`
  const [title = ''] = await seed(page, prefix, 2)
  await page.evaluate(`sessionStorage.setItem('e2e-refuse-play', '1')`)
  await playTrack(page, prefix, title)
  // Avant : message anglais du navigateur, puis saut au morceau suivant (refusé lui aussi).
  await expect(page.getByText(`« ${title} » est prêt : touche lecture pour l’écouter`)).toBeVisible()
  await expect(page.getByText('not allowed')).toHaveCount(0)
  const current = bar(page).getByRole('button', { name: `Ouvrir le lecteur : ${title}` })
  await expect(current).toBeVisible()
  await bar(page).getByRole('button', { name: 'Lecture', exact: true }).click()
  await expect(bar(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await expect(current).toBeVisible()
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(1)
})

test('téléphone : le son est toujours à 100 %, on dose avec les boutons du téléphone', async ({
  page,
  browserName,
}) => {
  await login(page)
  const prefix = `volume ${browserName} ${unique()}`
  const [title = ''] = await seed(page, prefix, 1)
  await playTrack(page, prefix, title)
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
  const gain = () =>
    page.evaluate<number>(`Math.round(window.__musix.player.masterNode.gain.value * 100) / 100`)
  // Grand écran : le curseur de volume s'applique (courbe au carré : 0,3² = 0,09).
  await page.setViewportSize({ width: 1280, height: 800 })
  await bar(page).getByRole('slider', { name: 'Volume' }).fill('0.3')
  await expect.poll(gain).toBe(0.09)
  // Téléphone : pas de curseur, donc 100 %, quel que soit le volume enregistré.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(gain).toBe(1)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect.poll(gain).toBe(0.09)
  // Volume remis à 100 % : il est enregistré sur le compte, partagé avec les autres tests.
  await bar(page).getByRole('slider', { name: 'Volume' }).fill('1')
  await expect.poll(gain).toBe(1)
})

/** Lecteurs contenant un vrai morceau (pas vides, pas le silence de déverrouillage). */
const LOADED_DECKS = `window.__musix.player.benchTaps().elements
  .filter((e) => e.src && !e.src.startsWith('blob:'))
  .map((e) => ({ playing: !e.paused, muted: e.muted }))`

/** Lance le premier d'une file de `count` morceaux, enchaînés sans fondu. */
async function playGapless(page: Page, prefix: string, count: number): Promise<string[]> {
  await login(page)
  const titles = await seed(page, prefix, count)
  await page.goto('/settings')
  await page.getByRole('radio', { name: /Gapless/ }).check()
  await playTrack(page, prefix, titles[0] ?? '')
  await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(0.5)
  return titles
}

test('écran verrouillé : iOS ne voit que le lecteur qui joue, avec précédent / suivant', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000)
  await page.addInitScript(`
    window.__actions = {}
    if (navigator.mediaSession) {
      const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession)
      navigator.mediaSession.setActionHandler = (name, handler) => {
        window.__actions[name] = Boolean(handler)
        return set(name, handler)
      }
    }
  `)
  const titles = await playGapless(page, `verrou ${browserName} ${unique()}`, 3)
  // Le suivant est préchargé, à l'arrêt : muet, donc écarté par WebKit de l'écran verrouillé.
  const expected = [
    { playing: false, muted: true },
    { playing: true, muted: false },
  ]
  const decks = async () =>
    (await page.evaluate<{ playing: boolean; muted: boolean }[]>(LOADED_DECKS)).sort(
      (a, b) => Number(a.playing) - Number(b.playing),
    )
  await expect.poll(decks, { timeout: 8_000 }).toEqual(expected)
  // Les lecteurs s'échangent leur rôle à chaque morceau : pareil après l'enchaînement.
  await expect(bar(page).getByRole('button', { name: `Ouvrir le lecteur : ${titles[1] ?? ''}` })).toBeVisible(
    { timeout: 25_000 },
  )
  await expect.poll(decks, { timeout: 8_000 }).toEqual(expected)

  const actions = await page.evaluate<Record<string, boolean>>('window.__actions')
  expect(actions).toMatchObject({ play: true, pause: true, previoustrack: true, nexttrack: true })
  // Présents, iOS affichait des sauts de quelques secondes à la place de précédent / suivant.
  expect(actions).not.toHaveProperty('seekforward')
  expect(actions).not.toHaveProperty('seekbackward')
})

test('pause pendant que le morceau suivant démarre : tout s’arrête vraiment', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000)
  // Démarrage lent du suivant (iPhone, réseau mobile) : play() met 2 s à répondre.
  await page.addInitScript(`
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (...args) {
      const started = play.apply(this, args)
      if (!window.__slow || !this.src || this.src.startsWith('blob:')) return started
      window.__slow = false
      window.__starting = true
      return started.then(() => new Promise((resolve) => setTimeout(resolve, 2000)))
    }
  `)
  await playGapless(page, `pausemix ${browserName} ${unique()}`, 2)
  await page.evaluate('window.__slow = true')
  await page.waitForFunction('window.__starting', undefined, { timeout: 20_000 })
  await page.evaluate('window.__musix.player.pause()')
  await page.waitForTimeout(3000)
  await expect(bar(page).getByRole('button', { name: 'Lecture', exact: true })).toBeVisible()
  const playing = `window.__musix.player.benchTaps().elements.some((e) => !e.paused)`
  expect(await page.evaluate(playing)).toBe(false)
  // Et le bouton lecture relance.
  await bar(page).getByRole('button', { name: 'Lecture', exact: true }).click()
  await expect.poll(() => page.evaluate(playing), { timeout: 5_000 }).toBe(true)
})

test('morceau suivant qui ne démarre pas : jamais « en lecture » sans son', async ({ page, browserName }) => {
  test.setTimeout(90_000)
  await page.addInitScript(`
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (...args) {
      if (window.__broken && this.src && !this.src.startsWith('blob:')) {
        window.__refused = true
        return Promise.reject(new DOMException('échec simulé', 'NotSupportedError'))
      }
      return play.apply(this, args)
    }
  `)
  await playGapless(page, `echec ${browserName} ${unique()}`, 2)
  await page.evaluate('window.__broken = true')
  await page.waitForFunction('window.__refused', undefined, { timeout: 20_000 })
  await expect(bar(page).getByRole('button', { name: 'Lecture', exact: true })).toBeVisible({
    timeout: 15_000,
  })
  // Le lecteur n'est pas bloqué : dès que c'est possible, un appui relance la musique.
  await page.evaluate('window.__broken = false')
  await bar(page).getByRole('button', { name: 'Lecture', exact: true }).click()
  await expect
    .poll(() => page.evaluate(`window.__musix.player.benchTaps().elements.some((e) => !e.paused)`), {
      timeout: 8_000,
    })
    .toBe(true)
})

test('boutons de l’écran verrouillé : le morceau reste devant le contexte audio', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000)
  // iOS envoie les boutons au dernier lecteur démarré, et `AudioContext.resume()` en est un, même
  // sur un contexte déjà en marche. On note l'ordre : un play() de morceau doit toujours finir.
  await page.addInitScript(`
    window.__starts = []
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (...args) {
      if (this.src && !this.src.startsWith('blob:')) window.__starts.push('morceau')
      return play.apply(this, args)
    }
    const resume = AudioContext.prototype.resume
    AudioContext.prototype.resume = function (...args) {
      window.__starts.push('contexte')
      return resume.apply(this, args)
    }
  `)
  const titles = await playGapless(page, `boutons ${browserName} ${unique()}`, 2)
  const last = () => page.evaluate<string | undefined>('window.__starts.at(-1)')
  // Pause puis lecture : c'est là que « pause » et « suivant » cessaient de répondre.
  await bar(page).getByRole('button', { name: 'Pause', exact: true }).click()
  await page.evaluate('window.__starts = []')
  await bar(page).getByRole('button', { name: 'Lecture', exact: true }).click()
  await expect(bar(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.waitForTimeout(500)
  expect(await last()).toBe('morceau')
  // Contexte suspendu par iOS puis relancé par l'app : pareil.
  await page.evaluate(
    `(() => { window.__starts = []; return window.__musix.player.audioContext.suspend() })()`,
  )
  await expect
    .poll(() => page.evaluate<string[]>('window.__starts'), { timeout: 5_000 })
    .toEqual(['contexte', 'morceau'])
  // Et après l'enchaînement sur le morceau suivant.
  await expect(bar(page).getByRole('button', { name: `Ouvrir le lecteur : ${titles[1] ?? ''}` })).toBeVisible(
    { timeout: 25_000 },
  )
  await page.waitForTimeout(500)
  expect(await last()).toBe('morceau')
})

test('pause demandée : une relance par iOS au déverrouillage ne redémarre pas la musique', async ({
  page,
  browserName,
}) => {
  test.setTimeout(60_000)
  // Boutons déclarés avec le nombre de lecteurs déjà créés : iOS ignore ceux déclarés trop tôt.
  await page.addInitScript(`
    window.__declared = {}
    window.__actions = {}
    const Native = window.AudioContext
    window.AudioContext = class extends Native {
      constructor(...args) { super(...args); window.__audioReady = true }
    }
    const set = MediaSession.prototype.setActionHandler
    MediaSession.prototype.setActionHandler = function (name, handler) {
      window.__declared[name] = Boolean(window.__audioReady)
      window.__actions[name] = handler
      return set.call(this, name, handler)
    }
  `)
  await playGapless(page, `relance ${browserName} ${unique()}`, 2)
  // Suivant et précédent grisés sur l'écran verrouillé : ils n'étaient déclarés qu'au chargement.
  const declared = await page.evaluate<Record<string, boolean>>('window.__declared')
  expect(declared.nexttrack).toBe(true)
  expect(declared.previoustrack).toBe(true)

  // Appuis rapprochés sur l'écran verrouillé, terminés par une pause.
  await page.evaluate(`(() => {
    const { play, pause } = window.__actions
    for (const press of [pause, play, pause, play, pause]) press({})
  })()`)
  await expect(bar(page).getByRole('button', { name: 'Lecture', exact: true })).toBeVisible()
  await page.waitForTimeout(800)
  await expect(bar(page).getByRole('button', { name: 'Lecture', exact: true })).toBeVisible()

  // iOS relance lui-même l'élément du morceau en pause : l'app doit le remettre en pause.
  const active = 'window.__musix.player.benchTaps().elements.find((e) => e.src && !e.muted)'
  await page.evaluate(`${active}.play().catch(() => undefined)`)
  await page.waitForTimeout(800)
  expect(await page.evaluate(`${active}.paused`)).toBe(true)
  await expect(bar(page).getByRole('button', { name: 'Lecture', exact: true })).toBeVisible()
})
