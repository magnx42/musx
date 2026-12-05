// Spike S1 : l'audio Web Audio survit-il à l'écran verrouillé dans une PWA iOS ?
// Code jetable, volontairement sans dépendance ni build. Voir docs/spikes/S1-audio-ios.md.
'use strict'

const TRACKS = [
  { src: 'audio/a.m4a', title: 'Piste A (120 BPM, la mineur)', cover: 'cover-a.png' },
  { src: 'audio/b.m4a', title: 'Piste B (120 BPM, sol majeur)', cover: 'cover-b.png' },
]
const FADE_S = 8 // durée du crossfade
// début du crossfade avant la fin de la piste (?lead=95 pour tester vite)
const LEAD_S = Number(new URLSearchParams(location.search).get('lead')) || 12
const LOG_KEY = 'musix-spike-s1-log'

const $ = (id) => document.getElementById(id)
const logEl = $('log')
let lines = JSON.parse(localStorage.getItem(LOG_KEY) || '[]')

let ctx = null
let decks = [] // { el, gain, source }
let current = 0
let running = false
let useWebAudio = true
let pending = null // transition armée
let trackIndex = 0
const stats = {
  transitions: 0,
  latency: { timeout: [], audioclock: [], timeupdate: [] },
  winners: {},
  interruptions: 0,
  stalls: 0,
}

function stamp() {
  const d = new Date()
  const t = ctx ? ctx.currentTime.toFixed(3) : '-'
  return `${d.toTimeString().slice(0, 8)} ctx=${t} ${document.visibilityState[0]}`
}

function log(msg, level = '') {
  const line = `${stamp()} ${msg}`
  lines.push(level ? `[${level}] ${line}` : line)
  if (lines.length > 2000) lines = lines.slice(-2000)
  localStorage.setItem(LOG_KEY, JSON.stringify(lines))
  render()
}

function levelOf(line) {
  for (const lvl of ['bad', 'warn', 'ok']) if (line.startsWith(`[${lvl}]`)) return lvl
  return ''
}

// Rendu en nœuds texte : les lignes contiennent l'UA et des messages d'erreur (jamais d'innerHTML).
function render() {
  const frag = document.createDocumentFragment()
  for (const line of lines.slice(-300)) {
    const div = document.createElement('div')
    const lvl = levelOf(line)
    if (lvl) div.className = lvl
    div.textContent = line
    frag.appendChild(div)
  }
  logEl.replaceChildren(frag)
  logEl.scrollTop = logEl.scrollHeight
}

function median(xs) {
  if (!xs.length) return NaN
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

function renderSummary() {
  const fmt = (name) => {
    const xs = stats.latency[name]
    if (!xs.length) return `${name.padEnd(11)} : —`
    const med = (median(xs) * 1000).toFixed(0)
    const max = (Math.max(...xs) * 1000).toFixed(0)
    return `${name.padEnd(11)} : n=${xs.length} médiane=${med} ms max=${max} ms`
  }
  $('summary').textContent = [
    `Transitions : ${stats.transitions}   interruptions : ${stats.interruptions}   stalls : ${stats.stalls}`,
    'Retard du déclencheur (vs instant prévu) :',
    fmt('audioclock'),
    fmt('timeout'),
    fmt('timeupdate'),
    `Déclencheur gagnant : ${JSON.stringify(stats.winners)}`,
  ].join('\n')
}

// Courbes equal-power : cos/sin sur un quart de période.
function curve(up) {
  const n = 256
  const c = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1)
    c[i] = up ? Math.sin((x * Math.PI) / 2) : Math.cos((x * Math.PI) / 2)
  }
  return c
}

function makeDeck() {
  const el = new Audio()
  el.preload = 'auto'
  el.setAttribute('playsinline', '')
  const deck = { el, gain: null, source: null }
  for (const ev of ['stalled', 'waiting', 'error', 'pause', 'ended']) {
    el.addEventListener(ev, () => {
      if (!running) return
      if (ev === 'stalled' || ev === 'waiting') stats.stalls++
      const lvl = ev === 'error' ? 'bad' : ev === 'pause' ? 'warn' : ''
      log(`deck${decks.indexOf(deck)} <${ev}> ${el.src.split('/').pop()} t=${el.currentTime.toFixed(2)}`, lvl)
      renderSummary()
    })
  }
  if (useWebAudio) {
    deck.source = ctx.createMediaElementSource(el)
    deck.gain = ctx.createGain()
    deck.source.connect(deck.gain).connect(ctx.destination)
  }
  return deck
}

function setMediaSession(track) {
  if (!('mediaSession' in navigator)) return
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: 'musix · spike S1',
    album: 'Test écran verrouillé',
    artwork: [{ src: track.cover, sizes: '512x512', type: 'image/png' }],
  })
}

async function playOn(deckIdx, track, fadeIn) {
  const deck = decks[deckIdx]
  deck.el.src = track.src
  deck.el.currentTime = 0
  if (useWebAudio) {
    const now = ctx.currentTime
    deck.gain.gain.cancelScheduledValues(now)
    if (fadeIn) deck.gain.gain.setValueCurveAtTime(curve(true), now, FADE_S)
    else deck.gain.gain.setValueAtTime(1, now)
  }
  await deck.el.play()
  setMediaSession(track)
  armTransition(deckIdx)
}

function armTransition(deckIdx) {
  // L'éventuelle transition précédente reste armée (déjà déclenchée) jusqu'à son propre nettoyage.
  if (pending && !pending.fired) disarm(pending)
  const el = decks[deckIdx].el
  const arm = () => {
    const remaining = el.duration - el.currentTime - LEAD_S
    if (!isFinite(remaining)) return
    const due = performance.now() / 1000 + Math.max(remaining, 0)
    const dueCtx = ctx ? ctx.currentTime + Math.max(remaining, 0) : null
    const p = { deckIdx, due, dueCtx, fired: false, seen: {}, cleanup: [] }
    pending = p

    // 1) Horloge audio : un ConstantSourceNode muet qui s'arrête à l'instant prévu.
    if (ctx) {
      const cs = ctx.createConstantSource()
      const sink = ctx.createGain()
      sink.gain.value = 0
      cs.connect(sink).connect(ctx.destination)
      cs.onended = () => fire(p, 'audioclock', ctx.currentTime - dueCtx)
      cs.start()
      cs.stop(dueCtx)
      p.cleanup.push(() => {
        cs.onended = null
        try {
          cs.stop()
        } catch {
          // déjà arrêté
        }
        cs.disconnect()
      })
    }
    // 2) setTimeout classique.
    const to = setTimeout(
      () => fire(p, 'timeout', performance.now() / 1000 - due),
      Math.max(remaining, 0) * 1000,
    )
    p.cleanup.push(() => clearTimeout(to))
    // 3) timeupdate de l'élément (cadence ~250 ms, pilotée par le lecteur).
    const onTu = () => {
      const left = el.duration - el.currentTime
      if (left <= LEAD_S) fire(p, 'timeupdate', LEAD_S - left)
    }
    el.addEventListener('timeupdate', onTu)
    p.cleanup.push(() => el.removeEventListener('timeupdate', onTu))
  }
  if (isFinite(el.duration)) arm()
  else el.addEventListener('loadedmetadata', arm, { once: true })
}

function disarm(p = pending) {
  if (!p) return
  p.cleanup.forEach((f) => f())
  p.cleanup = []
  if (pending === p) pending = null
}

function fire(p, trigger, late) {
  // Chaque déclencheur journalise son retard, même s'il arrive après le gagnant.
  if (p.seen[trigger]) return
  p.seen[trigger] = true
  stats.latency[trigger].push(Math.max(late, 0))
  if (p.fired) {
    log(`  déclencheur ${trigger} arrivé après coup : retard ${(late * 1000).toFixed(0)} ms`)
    renderSummary()
    return
  }
  p.fired = true
  stats.winners[trigger] = (stats.winners[trigger] || 0) + 1
  log(`TRANSITION via ${trigger}, retard ${(late * 1000).toFixed(0)} ms`, late > 0.25 ? 'warn' : 'ok')
  // On laisse les autres déclencheurs mesurer leur retard pendant 3 s, puis on nettoie.
  setTimeout(() => disarm(p), 3000)
  transition()
}

async function transition() {
  stats.transitions++
  renderSummary()
  const from = current
  const to = 1 - current
  trackIndex = (trackIndex + 1) % TRACKS.length
  const fromDeck = decks[from]
  if (useWebAudio) {
    const now = ctx.currentTime
    fromDeck.gain.gain.cancelScheduledValues(now)
    fromDeck.gain.gain.setValueCurveAtTime(curve(false), now, FADE_S)
  }
  try {
    await playOn(to, TRACKS[trackIndex], useWebAudio)
  } catch (e) {
    log(`play() du deck ${to} refusé : ${e.name} ${e.message}`, 'bad')
  }
  current = to
  // Sans Web Audio, pas de fondu possible sur iOS (volume en lecture seule) : coupure franche.
  setTimeout(() => fromDeck.el.pause(), useWebAudio ? FADE_S * 1000 + 200 : 0)
}

async function start() {
  if (running) return
  useWebAudio = $('webaudio').checked
  lines = []
  for (const k of Object.keys(stats.latency)) stats.latency[k] = []
  Object.assign(stats, { transitions: 0, winners: {}, interruptions: 0, stalls: 0 })
  log(`UA: ${navigator.userAgent}`)
  const standalone = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
  log(`standalone=${standalone} webaudio=${useWebAudio}`)

  if (navigator.audioSession) {
    try {
      navigator.audioSession.type = 'playback'
      log(`audioSession.type = ${navigator.audioSession.type}`, 'ok')
    } catch (e) {
      log(`audioSession indisponible : ${e.message}`, 'warn')
    }
  } else {
    log('navigator.audioSession non supporté', 'warn')
  }

  if (useWebAudio) {
    ctx = new AudioContext({ latencyHint: 'playback' })
    ctx.onstatechange = () => {
      if (!ctx) return
      if (ctx.state !== 'running') stats.interruptions++
      log(`AudioContext.state = ${ctx.state}`, ctx.state === 'running' ? 'ok' : 'bad')
      renderSummary()
    }
    await ctx.resume()
    log(`AudioContext ${ctx.state}, sampleRate=${ctx.sampleRate}, baseLatency=${ctx.baseLatency}`)
  }
  decks = [makeDeck(), makeDeck()]
  running = true
  current = 0
  trackIndex = 0

  if ('mediaSession' in navigator) {
    const handlers = {
      play: async () => {
        log('mediaSession: play')
        if (ctx) await ctx.resume()
        await decks[current].el.play()
      },
      pause: () => {
        log('mediaSession: pause')
        decks[current].el.pause()
      },
      nexttrack: () => {
        log('mediaSession: nexttrack')
        if (pending) fire(pending, 'timeout', 0)
      },
    }
    for (const [action, fn] of Object.entries(handlers)) {
      try {
        navigator.mediaSession.setActionHandler(action, fn)
      } catch {
        // action non supportée
      }
    }
  }

  try {
    await playOn(0, TRACKS[0], false)
    log('Lecture démarrée. Verrouille l’écran maintenant et laisse tourner au moins 5 min.', 'ok')
  } catch (e) {
    log(`play() refusé : ${e.name} ${e.message}`, 'bad')
  }
  tick()
}

function stop() {
  running = false
  disarm(pending)
  decks.forEach((d) => d.el.pause())
  if (ctx) ctx.close()
  ctx = null
  log('Test arrêté.')
  renderSummary()
}

function tick() {
  if (!running) return
  const el = decks[current]?.el
  if (el && isFinite(el.duration)) {
    const state = ctx ? ctx.state : 'sans Web Audio'
    $('now').textContent =
      `${TRACKS[trackIndex].title}\n${el.currentTime.toFixed(1)} / ${el.duration.toFixed(1)} s  ctx=${state}`
    $('bar').style.width = `${(100 * el.currentTime) / el.duration}%`
  }
  requestAnimationFrame(tick)
}

document.addEventListener('visibilitychange', () => log(`visibility = ${document.visibilityState}`))
window.addEventListener('pagehide', () => log('pagehide', 'warn'))
window.addEventListener('pageshow', () => log('pageshow'))
window.addEventListener('freeze', () => log('freeze', 'bad'))
window.addEventListener('resume', () => log('resume'))

$('start').addEventListener('click', start)
$('stop').addEventListener('click', stop)
$('next').addEventListener('click', () => {
  if (pending) fire(pending, 'timeout', 0)
})
$('clear').addEventListener('click', () => {
  lines = []
  localStorage.removeItem(LOG_KEY)
  render()
})
$('copy').addEventListener('click', async () => {
  const text = [$('summary').textContent, '', ...lines].join('\n')
  try {
    await navigator.clipboard.writeText(text)
    log('Journal copié', 'ok')
  } catch {
    log('Copie refusée', 'warn')
  }
})
render()
renderSummary()
