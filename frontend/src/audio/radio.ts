/**
 * Moteur de la radio (D-029, D-030). La liste complète des suggestions est affichée sous la
 * file réelle (store `useRadio`) ; seules les RADIO_AHEAD premières sont téléchargées.
 *
 * À chaque tour (toutes les 2 s, et juste après une action : déplacer, toucher, retirer) :
 * 1. statut des téléchargements en cours ;
 * 2. « toucher pour jouer » : dès que le fichier est là, il passe juste après le morceau en
 *    cours et démarre (sans attendre l'analyse : l'utilisateur l'a demandé maintenant) ;
 * 3. les entrées prêtes EN TÊTE passent dans la file réelle (l'ordre affiché est respecté) ;
 *    en fin de morceau sans rien de prêt, une entrée seulement téléchargée passe quand même ;
 * 4. les indisponibles disparaissent ;
 * 5. fenêtre : les RADIO_AHEAD premières entrées non demandées sont téléchargées (déplacer une
 *    suggestion vers le haut la fait entrer dans la fenêtre) ;
 * 6. moins de REFILL_BELOW suggestions : nouvelle série tirée du morceau en cours ;
 * 7. jamais de blanc : rien de jouable et fin proche → un similaire de la bibliothèque.
 * Lancer autre chose change la source de la file : la radio s'arrête et sa liste disparaît.
 */
import { api } from '@/lib/api'
import type { RadioItem, Suggestion, Track } from '@/lib/types'
import { usePlayer } from '@/stores/player'
import { useRadio, type RadioEntry } from '@/stores/radio'

import { usefulEnd } from './transition'

export const RADIO_AHEAD = 3
const REFILL_BELOW = 10
const TICK_MS = 2000
/** En dessous, on prend ce qui est jouable plutôt que rien (fin de morceau). */
const STARVING_S = 25

export interface RadioDeps {
  current: () => Track | null
  position: () => number
  /** Met le morceau juste après celui en cours et le lance. */
  playNext: (track: Track) => Promise<void>
}

let deps: RadioDeps | null = null
let timer = 0
let soon = 0
let running = false
let unsubscribe: (() => void) | null = null

function active(): boolean {
  const context = useRadio.getState().context
  return context !== null && usePlayer.getState().context === context
}

function upcoming(): number {
  const s = usePlayer.getState()
  return Math.max(0, s.queue.length - s.index - 1)
}

function remainingS(): number {
  const current = deps?.current()
  return current && deps ? usefulEnd(current) - deps.position() : Infinity
}

function append(track: Track) {
  const s = usePlayer.getState()
  if (s.queue.slice(s.index + 1).some((item) => item.track.id === track.id)) return
  s.append([track])
}

function asPrefetch(e: RadioEntry) {
  const s = e.suggestion
  return {
    youtube_id: s.youtube_id,
    title: s.title,
    artists: s.artists,
    album: s.album,
    duration_s: s.duration_s,
    thumbnail: s.thumbnail,
    kind: s.kind === 'live' ? null : s.kind,
  }
}

function apply(item: RadioItem) {
  const radio = useRadio.getState()
  radio.update(item.youtube_id, {
    jobId: item.job_id,
    progress: item.progress,
    track: item.track,
    status:
      item.status === 'error'
        ? 'error'
        : item.ready
          ? 'ready'
          : item.downloaded
            ? 'downloaded'
            : 'downloading',
  })
}

async function refreshStatus() {
  const pending = useRadio
    .getState()
    .entries.filter((e) => e.jobId !== null && (e.status === 'downloading' || e.status === 'downloaded'))
  if (!pending.length) return
  const query = pending.map((e) => `jobs=${String(e.jobId)}`).join('&')
  for (const item of await api.get<RadioItem[]>(`/api/radio/status?${query}`)) apply(item)
}

async function handlePlayNow() {
  const entry = useRadio.getState().entries.find((e) => e.playNow)
  if (!entry || !deps) return
  if ((entry.status === 'downloaded' || entry.status === 'ready') && entry.track) {
    useRadio.getState().remove(entry.key)
    await deps.playNext(entry.track)
  }
}

function promote() {
  const starving = upcoming() === 0 && remainingS() < STARVING_S
  for (;;) {
    const head = useRadio.getState().entries[0]
    if (!head?.track) return
    const playable = head.status === 'ready' || (head.status === 'downloaded' && starving)
    if (!playable) return
    useRadio.getState().remove(head.key)
    append(head.track)
  }
}

function dropErrors() {
  const radio = useRadio.getState()
  for (const e of radio.entries.filter((x) => x.status === 'error')) radio.remove(e.key)
}

async function fillWindow() {
  const entries = useRadio.getState().entries
  const wanted = [
    ...entries.slice(0, RADIO_AHEAD).filter((e) => e.status === 'idle'),
    ...entries.filter((e) => e.playNow && e.status === 'idle'),
  ]
  const unique = [...new Map(wanted.map((e) => [e.key, e])).values()]
  if (!unique.length) return
  for (const e of unique) useRadio.getState().update(e.key, { status: 'downloading' })
  try {
    const items = await api.post<RadioItem[]>('/api/radio/prefetch', { items: unique.map(asPrefetch) })
    for (const item of items) apply(item)
  } catch (error) {
    for (const e of unique) useRadio.getState().update(e.key, { status: 'idle' })
    throw error
  }
}

async function refill() {
  const current = deps?.current()
  const radio = useRadio.getState()
  if (!current || radio.entries.length >= REFILL_BELOW) return
  const inQueue = usePlayer
    .getState()
    .queue.map((q) => q.track.youtube_id)
    .filter((id): id is string => id !== null)
  const exclude = [...new Set([...radio.seen, ...inQueue])].slice(-1800)
  const more = await api.post<Suggestion[]>(
    '/api/radio/suggestions',
    // Suite de playlist : radios croisées de plusieurs de ses morceaux ; sinon le morceau en cours.
    radio.seeds.length ? { seed_track_ids: radio.seeds, exclude } : { seed_track_id: current.id, exclude },
  )
  useRadio.getState().add(more)
}

async function avoidSilence() {
  const current = deps?.current()
  if (!current || upcoming() > 0 || remainingS() > STARVING_S) return
  const hasPlayable = useRadio.getState().entries.some((e) => e.track)
  if (hasPlayable) return
  const similar = await api.get<Track[]>(`/api/tracks/${String(current.id)}/radio?limit=8`)
  const queued = new Set(usePlayer.getState().queue.map((q) => q.track.id))
  const pick = similar.find((t) => !queued.has(t.id))
  if (pick) append(pick)
}

async function tick() {
  if (running) return
  if (!active()) {
    stopRadio()
    return
  }
  running = true
  try {
    await refreshStatus()
    await handlePlayNow()
    promote()
    dropErrors()
    await fillWindow()
    await refill()
    useRadio.getState().setOffline(false)
  } catch {
    // Réseau / YouTube indisponible : la bibliothèque évite le blanc, on réessaie au tour suivant.
    useRadio.getState().setOffline(true)
  }
  try {
    await avoidSilence()
  } catch {
    // hors ligne : rien de plus à faire
  } finally {
    running = false
  }
}

/** Un tour dès que possible (après une action : déplacer, toucher, retirer, changer de morceau). */
export function radioSoon() {
  if (!timer) return
  window.clearTimeout(soon)
  soon = window.setTimeout(() => void tick(), 120)
}

function startLoop(d: RadioDeps) {
  deps = d
  window.clearInterval(timer)
  timer = window.setInterval(() => void tick(), TICK_MS)
  // Les actions sur la liste (déplacer, toucher, retirer) déclenchent un tour tout de suite.
  unsubscribe?.()
  unsubscribe = useRadio.subscribe((next, prev) => {
    // Pas pendant un tour : ses propres mises à jour (suivi des téléchargements) relançaient un
    // tour toutes les 120 ms, soit ~10 requêtes par seconde tant qu'un morceau se téléchargeait.
    if (next.entries !== prev.entries && !running) radioSoon()
  })
  void tick()
}

/** Morceau lancé sans contexte : la radio part de lui. */
export function startRadio(context: string, seed: Track, d: RadioDeps) {
  useRadio.getState().begin(context, seed.youtube_id ? [seed.youtube_id] : [])
  startLoop(d)
}

/** Fin d'une playlist, d'un album, des Favoris, d'un mix : la radio prend le relais dans la même
 * file, avec des sons du même style (radios croisées de plusieurs de ses morceaux, D-052). */
export function startContinuation(context: string, tracks: Track[], d: RadioDeps) {
  const pool = tracks.filter((t) => t.youtube_id)
  // Jusqu'à 6 graines réparties sur toute la playlist (pas seulement ses derniers morceaux).
  const step = Math.max(1, Math.floor(pool.length / 6))
  const seeds = pool
    .filter((_, i) => i % step === 0)
    .slice(0, 6)
    .map((t) => t.id)
  const seen = pool.map((t) => t.youtube_id).filter((id): id is string => id !== null)
  useRadio.getState().begin(context, seen, seeds)
  startLoop(d)
}

/** Après un rechargement de l'app : reprendre la radio là où elle en était. */
export function resumeRadio(d: RadioDeps): boolean {
  const context = useRadio.getState().context
  if (!context || usePlayer.getState().queue.length === 0) {
    useRadio.getState().end()
    return false
  }
  usePlayer.setState({ context })
  startLoop(d)
  return true
}

/** Le morceau a changé : la radio se met à jour sans attendre le prochain tour. */
export function radioAdvanced() {
  radioSoon()
}

export function stopRadio() {
  window.clearInterval(timer)
  window.clearTimeout(soon)
  timer = 0
  unsubscribe?.()
  unsubscribe = null
  if (useRadio.getState().context !== null && !active()) useRadio.getState().end()
}
