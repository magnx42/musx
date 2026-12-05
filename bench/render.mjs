// Banc d'essai automix : rend chaque transition avec le VRAI moteur (Chromium piloté par
// Playwright), capture la sortie finale et les deux decks isolés, en temps réel.
//
//   node bench/render.mjs [--base http://localhost:3000] [--out test-renders] [--seed 7] [--limit 15]
//                         [--series both|mixed|compatible] [--compatible-limit 12]
//                         [--pairs bench/pairs.json]   (rejoue exactement les mêmes paires : avant / après)
//                         [--browser chromium|webkit]
//
// Prérequis : `make dev` (API + front) et une bibliothèque analysée (bench/download.py).
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(here, '../frontend/package.json'))
const playwright = require('@playwright/test')

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), []),
)
const BASE = args.base ?? 'http://localhost:3000'
const OUT = resolve(args.out ?? join(here, '../test-renders'))
const SEED = Number(args.seed ?? 7)
const LIMIT = Number(args.limit ?? 15)
const BEFORE_S = 20
const AFTER_S = 20
const SETTINGS = { mode: 'automix', crossfadeSeconds: 6, maxTransitionSeconds: 12, reorderForMix: false }

/** Mélange déterministe (graine fixe : le banc est reproductible). */
function shuffle(items, seed) {
  const out = [...items]
  let s = seed
  const rand = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const slug = (t) => t.normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 28).toLowerCase()

const password = process.env.MUSIX_BENCH_PASSWORD ?? readFileSync(join(here, '../.dev-data/dev-password.txt'), 'utf8').trim()
const user = process.env.MUSIX_BENCH_USER ?? 'musix'

// --browser webkit : moteur de Safari (iPhone = cible n° 1), pour comparer le comportement du time-stretch.
const BROWSER = args.browser ?? 'chromium'
const browser = await playwright[BROWSER].launch(
  BROWSER === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] } : {},
)
const page = await browser.newPage()
page.on('pageerror', (e) => console.error('  [page]', e.message))

let files = {}
await page.exposeFunction('benchSave', (name, base64, last) => {
  files[name] = (files[name] ?? '') + base64
  if (last) {
    writeFileSync(name, Buffer.from(files[name], 'base64'))
    delete files[name]
  }
})

await page.goto(`${BASE}/login`)
await page.getByLabel('Identifiant').fill(user)
await page.getByLabel('Mot de passe').fill(password)
await page.getByRole('button', { name: 'Se connecter' }).click()
await page.waitForURL(`${BASE}/`)
await page.evaluate((settings) => {
  const raw = JSON.parse(localStorage.getItem('musix-player') ?? '{"state":{},"version":1}')
  raw.state = { ...raw.state, settings, queue: [], index: -1, position: 0 }
  localStorage.setItem('musix-player', JSON.stringify(raw))
}, SETTINGS)
await page.reload()
await page.waitForFunction(() => window.__musix?.player)

const tracks = await page.evaluate(async () => (await (await fetch('/api/tracks?limit=2000&sort=title')).json()).items)
const playlist = shuffle(tracks.filter((t) => t.analysis_version), SEED)

/** Rapport de tempo beatmatchable (±8 %, demi/double compris), comme le planificateur. */
function tempoCompatible(a, b) {
  if (!a.bpm || !b.bpm || !a.mixable || !b.mixable) return false
  return [1, 2, 0.5].some((m) => Math.abs(a.bpm / (b.bpm * m) - 1) <= 0.08)
}

// Série 1 : playlist mélangée telle quelle (ce que vit l'utilisateur en mode aléatoire).
const mixed = playlist.slice(0, -1).map((a, i) => [a, playlist[i + 1]]).slice(0, LIMIT)
// Série 2 : paires compatibles en tempo (sinon l'alignement des beats n'est jamais mesuré :
// un tirage aléatoire tombe surtout sur des tempos éloignés → echo out sans beatmatch).
const compatible = []
const usedPairs = new Set()
for (const a of playlist) {
  for (const b of playlist) {
    const key = `${a.id}>${b.id}`
    if (a.id === b.id || usedPairs.has(key) || usedPairs.has(`${b.id}>${a.id}`) || !tempoCompatible(a, b)) continue
    if (compatible.filter(([x]) => x.id === a.id).length >= 2) break
    usedPairs.add(key)
    compatible.push([a, b])
  }
}
const SERIES = args.series ?? 'both'
let pairs = [
  ...(SERIES !== 'compatible' ? mixed.map((p) => ['m', p]) : []),
  ...(SERIES !== 'mixed' ? compatible.slice(0, Number(args['compatible-limit'] ?? 12)).map((p) => ['c', p]) : []),
]
if (args.pairs) {
  // Paires imposées (identifiants de morceaux) : la bibliothèque évolue (radio, ajouts), le tirage
  // aléatoire aussi ; pour comparer deux versions du moteur, on rejoue exactement les mêmes.
  const byId = new Map(tracks.map((t) => [t.id, t]))
  const wanted = JSON.parse(readFileSync(resolve(args.pairs), 'utf8')).pairs
  pairs = wanted
    .map(({ id, a, b }) => [id.match(/^\d+(\w)/)?.[1] ?? 'c', [byId.get(a), byId.get(b)], Number(id.match(/^\d+/)?.[0])])
    .filter(([, [a, b]]) => a && b)
  if (pairs.length < wanted.length) console.log(`${wanted.length - pairs.length} paire(s) introuvable(s) dans la bibliothèque`)
}
console.log(`${playlist.length} morceaux · ${pairs.length} transitions (graine ${SEED}, série ${SERIES})`)
mkdirSync(OUT, { recursive: true })

let recorderReady = false
const index = []
for (const [n, [series, [a, b], number]] of pairs.entries()) {
  const id = `${String(number ?? n + 1).padStart(2, '0')}${series}-${slug(a.title)}--${slug(b.title)}`
  const dir = join(OUT, id)
  mkdirSync(dir, { recursive: true })
  process.stdout.write(`${id} … `)

  await page.evaluate(() => window.__musix.player.pause())
  await page.evaluate(async ([ta, tb]) => {
    await window.__musix.player.playTracks([ta, tb], 0)
  }, [a, b])
  if (!recorderReady) {
    await page.evaluate(async () => {
      const ctx = window.__musix.player.audioContext
      await ctx.audioWorklet.addModule('/bench/recorder-worklet.js')
      const node = new AudioWorkletNode(ctx, 'bench-recorder', { numberOfInputs: 3, numberOfOutputs: 1 })
      const taps = window.__musix.player.benchTaps()
      taps.decks[0].connect(node, 0, 0)
      taps.decks[1].connect(node, 0, 1)
      taps.output.connect(node, 0, 2)
      // Banc silencieux : la sortie finale n'atteint plus les haut-parleurs (le graphe reste tiré par
      // l'enregistreur, relié à la destination par un gain nul) ; ce qui est mesuré ne change pas.
      taps.output.disconnect(ctx.destination)
      const sink = ctx.createGain()
      sink.gain.value = 0
      node.connect(sink).connect(ctx.destination)
      window.__bench = { node, chunks: [] }
      node.port.onmessage = (e) => {
        if (e.data.type === 'chunk') window.__bench.chunks.push(...e.data.buffers)
        if (e.data.type === 'started') window.__bench.startTime = e.data.time
        if (e.data.type === 'stopped') window.__bench.stopped = true
      }
    })
    recorderReady = true
  }

  // Plan automix (serveur) : attendu jusqu'à 10 s.
  const waitPlan = () =>
    page
      .waitForFunction(() => window.__musix.player.debug().plan, null, { timeout: 15_000 })
      .then((h) => h.jsonValue())
      .catch(() => null)
  let plan = await waitPlan()
  if (!plan) {
    // Diagnostic : on note l'état du lecteur, puis un second essai.
    const state = await page.evaluate(() => {
      const d = window.__musix.player.debug()
      return { a: d.aTrack?.id ?? null, b: d.bTrack?.id ?? null, aPosition: Math.round(d.aPosition) }
    })
    console.log(`\n  pas de plan après 15 s (état ${JSON.stringify(state)}), nouvel essai … `)
    await page.evaluate(async ([ta, tb]) => {
      await window.__musix.player.playTracks([ta, tb], 0)
    }, [a, b])
    plan = await waitPlan()
  }
  if (!plan) {
    console.log('toujours pas de plan (ignorée)')
    continue
  }
  const seekTo = Math.max(0, plan.a_start - BEFORE_S)
  await page.evaluate((t) => window.__musix.player.seek(t), seekTo)
  await page.waitForTimeout(700)
  await page.evaluate(() => {
    window.__bench.chunks = []
    window.__bench.stopped = false
    window.__bench.node.port.postMessage('start')
  })

  // Suivi pendant la lecture : écart de phase, instant réel de la transition.
  const samples = []
  let t0 = null
  let decks = null
  let lateMs = null
  const deadline = Date.now() + (BEFORE_S + plan.duration + AFTER_S + 15) * 1000
  for (;;) {
    const d = await page.evaluate(() => window.__musix.player.debug())
    if (d.active && t0 === null) {
      t0 = d.transitionStart
      decks = { a: d.aDeckIndex, b: d.bDeckIndex }
      lateMs = d.lateMs
    }
    if (d.active && d.phaseErrorMs !== null) samples.push({ t: d.contextTime, phaseErrorMs: d.phaseErrorMs, bRate: d.bRate, aRate: d.aRate, aPos: d.aPosition, bPos: d.bPosition })
    if (t0 !== null && d.contextTime > t0 + plan.duration + AFTER_S) break
    if (Date.now() > deadline) break
    await page.waitForTimeout(100)
  }
  await page.evaluate(() => window.__bench.node.port.postMessage('stop'))
  await page.waitForFunction(() => window.__bench.stopped)
  await page.evaluate(() => window.__musix.player.pause())

  // Écriture des WAV (16 bits) depuis la page : sortie stéréo, decks en mono.
  const meta = await page.evaluate(async (dirPath) => {
    const { chunks, startTime } = window.__bench
    const rate = window.__musix.player.audioContext.sampleRate
    const frames = chunks.length * 128
    function wav(channels) {
      const n = channels[0].length
      const buf = new ArrayBuffer(44 + n * channels.length * 2)
      const v = new DataView(buf)
      const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
      w(0, 'RIFF'); v.setUint32(4, 36 + n * channels.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ')
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels.length, true)
      v.setUint32(24, rate, true); v.setUint32(28, rate * channels.length * 2, true)
      v.setUint16(32, channels.length * 2, true); v.setUint16(34, 16, true); w(36, 'data')
      v.setUint32(40, n * channels.length * 2, true)
      let o = 44
      for (let i = 0; i < n; i++) for (const ch of channels) {
        const s = Math.max(-1, Math.min(1, ch[i]))
        v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true)
        o += 2
      }
      return new Uint8Array(buf)
    }
    function gather(input, channel) {
      const out = new Float32Array(frames)
      chunks.forEach((block, k) => out.set(block[input * 2 + channel], k * 128))
      return out
    }
    const mono = (i) => { const l = gather(i, 0), r = gather(i, 1); return l.map((x, k) => (x + r[k]) / 2) }
    const outputs = { 'deck0.wav': wav([mono(0)]), 'deck1.wav': wav([mono(1)]), 'master.wav': wav([gather(2, 0), gather(2, 1)]) }
    for (const [name, bytes] of Object.entries(outputs)) {
      // Multiple de 3 octets : sinon un « = » de remplissage base64 au milieu tronque le fichier.
      const step = 3 * (1 << 19)
      for (let o = 0; o < bytes.length; o += step) {
        let bin = ''
        const part = bytes.subarray(o, o + step)
        for (let i = 0; i < part.length; i += 0x8000) bin += String.fromCharCode(...part.subarray(i, i + 0x8000))
        await window.benchSave(`${dirPath}/${name}`, btoa(bin), o + step >= bytes.length)
      }
    }
    return { startTime, sampleRate: rate, frames }
  }, dir)

  const record = {
    id,
    a: { id: a.id, title: a.title, artist: a.artist, bpm: a.bpm, camelot: a.camelot },
    b: { id: b.id, title: b.title, artist: b.artist, bpm: b.bpm, camelot: b.camelot },
    plan,
    recording: meta,
    t0_in_recording: t0 === null ? null : t0 - meta.startTime,
    decks,
    trigger_late_ms: lateMs,
    browser: BROWSER,
    phase_samples: samples,
  }
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(record, null, 1))
  index.push(id)
  const errs = samples.map((s) => Math.abs(s.phaseErrorMs)).sort((x, y) => x - y)
  console.log(`${plan.type}${plan.beatmatch ? ' (beatmatch)' : ''} · déclencheur ${lateMs ?? '?'} ms · phase estimée médiane ${errs.length ? errs[errs.length >> 1].toFixed(1) : '—'} ms`)
}
writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 1))
await browser.close()
