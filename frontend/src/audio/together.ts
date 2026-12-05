/**
 * Écouter ensemble (D-037) : plusieurs appareils jouent la même chose au même instant.
 *
 * - Chaque action explicite (lecture, pause, saut, déplacement, file modifiée) part au serveur
 *   avec la position ; le serveur l'ancre sur son horloge et la diffuse aux autres (SSE).
 * - Chaque appareil estime le décalage entre son horloge et celle du serveur (aller-retour le
 *   plus court sur 5 mesures) et calcule où il doit en être : position + temps écoulé.
 * - Les enchaînements automatiques (automix) ne sont pas envoyés : chacun exécute le même plan.
 *   L'hôte envoie un battement toutes les 5 s ; les autres se recalent s'ils dérivent de plus
 *   de 250 ms (jamais pendant une transition).
 */
import { create } from 'zustand'

import { onUserAction, player } from '@/audio/controller'
import type { User } from '@/features/auth/auth'
import { api, request } from '@/lib/api'
import { reportToServer } from '@/lib/clientLog'
import { t } from '@/lib/i18n'
import type { Person, Track } from '@/lib/types'
import { usePlayer } from '@/stores/player'
import { toast } from '@/stores/toasts'

export interface TogetherSession {
  id: string
  host: Person
  members: Person[]
  invited: string[]
  track_ids: number[]
  tracks: Track[] | null
  index: number
  playing: boolean
  position: number
  anchor_ms: number
  version: number
  updated_by: number | null
  heartbeat: boolean
}

export interface TogetherInvite {
  sessionId: string
  from: Person
}

interface TogetherState {
  session: TogetherSession | null
  invite: TogetherInvite | null
}

export const useTogether = create<TogetherState>(() => ({ session: null, invite: null }))

const HEARTBEAT_MS = 5000
const DRIFT_CHECK_MS = 2000
const DRIFT_TOLERANCE_S = 0.25

let me: User | null = null
let offsetMs = 0
let applying = 0
let pushTimer: number | undefined
let lastQueueKey = ''
const tracksById = new Map<number, Track>()

const serverNow = () => Date.now() + offsetMs
// Recalages successifs sans effet (lecture bloquée, réseau) : on espace au lieu de boucler.
let fruitlessResyncs = 0
let resyncPauseUntil = 0

/** Décalage d'horloge : on garde la mesure à l'aller-retour le plus court. */
async function syncClock() {
  let best = Infinity
  for (let i = 0; i < 5; i += 1) {
    const t0 = Date.now()
    try {
      const { now_ms } = await api.get<{ now_ms: number }>('/api/together/clock')
      const t1 = Date.now()
      if (t1 - t0 < best) {
        best = t1 - t0
        offsetMs = now_ms - (t0 + t1) / 2
      }
    } catch {
      return
    }
  }
}

function expectedPosition(session: TogetherSession): number {
  return session.playing
    ? session.position + Math.max(0, serverNow() - session.anchor_ms) / 1000
    : session.position
}

function localState() {
  const state = usePlayer.getState()
  return {
    track_ids: state.queue.map((item) => item.track.id),
    index: state.index,
    playing: player.playing,
    position: player.position,
  }
}

function queueKey(ids: number[]) {
  return ids.join(',')
}

/** Partage l'état local (action de l'utilisateur), regroupé sur 120 ms. */
function schedulePush(heartbeat = false) {
  if (!useTogether.getState().session || applying > 0) return
  window.clearTimeout(pushTimer)
  pushTimer = window.setTimeout(
    () => {
      const body = { ...localState(), heartbeat }
      lastQueueKey = queueKey(body.track_ids)
      request<TogetherSession>('/api/together/state', { method: 'PUT', body: JSON.stringify(body) })
        .then((session) => {
          remember(session)
        })
        .catch(() => undefined)
    },
    heartbeat ? 0 : 120,
  )
}

function remember(session: TogetherSession) {
  for (const track of session.tracks ?? []) tracksById.set(track.id, track)
  useTogether.setState({ session })
}

// Un seul recalage à la fois : deux démarrages simultanés s'interrompaient (« play() interrupted
// by pause() »). Pendant qu'un état s'applique, seul le plus récent reçu attend son tour.
let applying$: Promise<void> | null = null
let queued: TogetherSession | null = null

function apply(session: TogetherSession): Promise<void> {
  queued = session
  applying$ ??= (async () => {
    try {
      while (queued) {
        const next = queued
        queued = null
        await applyOne(next)
      }
    } finally {
      applying$ = null
    }
  })()
  return applying$
}

/** Applique l'état reçu d'un autre appareil. */
async function applyOne(session: TogetherSession) {
  const tracks = session.track_ids.map((id) => tracksById.get(id))
  if (tracks.some((t) => t === undefined)) {
    // File inconnue ici (message manqué) : on relit la session complète.
    const full = await api.get<TogetherSession | null>('/api/together')
    if (!full) return
    remember(full)
    await applyOne(full)
    return
  }
  applying += 1
  try {
    lastQueueKey = queueKey(session.track_ids)
    reportToServer('info', 'écoute ensemble : état appliqué', {
      version: session.version,
      index: session.index,
      playing: session.playing,
      tracks: session.track_ids.length,
    })
    await player.syncTo({
      tracks: tracks as Track[],
      index: session.index,
      position: expectedPosition(session),
      playing: session.playing,
    })
  } catch (error) {
    reportToServer('error', `écoute ensemble : ${String(error)}`, { version: session.version })
  } finally {
    applying -= 1
  }
}

/** Événement « together » du flux temps réel. */
export function receiveSession(session: TogetherSession) {
  const previous = useTogether.getState().session
  // Le serveur ne place un compte que dans une session à la fois : un état qui nous compte
  // parmi ses membres fait foi (même si on croyait être ailleurs) ; sinon on n'y est plus.
  if (!session.members.some((m) => m.id === me?.id)) {
    if (previous?.id === session.id) useTogether.setState({ session: null })
    return
  }
  const joined = previous?.members.map((m) => m.id) ?? []
  for (const member of session.members) {
    if (previous && !joined.includes(member.id) && member.id !== me?.id) {
      toast.info(t(`${member.username} écoute avec toi`, `${member.username} is listening with you`))
    }
  }
  for (const member of previous?.members ?? []) {
    if (!session.members.some((m) => m.id === member.id) && member.id !== me?.id) {
      toast.info(t(`${member.username} a quitté l'écoute`, `${member.username} left the session`))
    }
  }
  remember(session)
  if (session.updated_by === me?.id) return
  // Battement de l'hôte : simple recalage (voir driftCheck) si on joue déjà la même chose.
  if (session.heartbeat && sameTrack(session)) return
  void apply(session)
}

export function receiveInvite(invite: TogetherInvite) {
  if (useTogether.getState().session?.id === invite.sessionId) return
  useTogether.setState({ invite })
}

function sameTrack(session: TogetherSession) {
  const state = usePlayer.getState()
  return state.queue[state.index]?.track.id === session.track_ids[session.index]
}

/** Écoute en cours : chaque appareil se recale s'il dérive (sauf l'hôte, qui donne le tempo). */
function driftCheck() {
  const session = useTogether.getState().session
  if (!session || !me || session.host.id === me.id || applying > 0 || player.mixing) return
  if (!session.playing || !sameTrack(session)) return
  const drift = player.position - expectedPosition(session)
  if (Math.abs(drift) <= DRIFT_TOLERANCE_S) {
    fruitlessResyncs = 0
    return
  }
  if (Date.now() < resyncPauseUntil) return
  fruitlessResyncs += 1
  if (fruitlessResyncs > 3) {
    // Le recalage ne prend pas (son bloqué par le navigateur ?) : une tentative toutes les 15 s.
    resyncPauseUntil = Date.now() + 15_000
    reportToServer('warning', 'écoute ensemble : recalage sans effet', {
      drift_ms: Math.round(drift * 1000),
      playing: player.playing,
    })
    fruitlessResyncs = 0
    return
  }
  reportToServer('info', 'écoute ensemble : recalage', { drift_ms: Math.round(drift * 1000) })
  void apply(session)
}

function heartbeat() {
  const session = useTogether.getState().session
  if (session && me && session.host.id === me.id && player.playing && !player.mixing) {
    schedulePush(true)
  }
}

// --- Actions ---------------------------------------------------------------------------

export async function startTogether(): Promise<TogetherSession> {
  await syncClock()
  const session = await api.post<TogetherSession>('/api/together', localState())
  remember(session)
  lastQueueKey = queueKey(session.track_ids)
  return session
}

export async function inviteToListen(username: string) {
  if (!useTogether.getState().session) await startTogether()
  remember(await api.post<TogetherSession>('/api/together/invite', { username }))
}

export async function joinTogether(sessionId: string) {
  // Dans le toucher « Rejoindre », avant les échanges réseau : sinon le navigateur ne voit
  // plus de geste de l'utilisateur et refuse de lancer le son.
  player.unlockAudio()
  await syncClock()
  const session = await api.post<TogetherSession>(`/api/together/${sessionId}/join`)
  useTogether.setState({ invite: null })
  remember(session)
  await apply(session)
}

export async function leaveTogether() {
  await api.post<undefined>('/api/together/leave').catch(() => undefined)
  useTogether.setState({ session: null })
}

// --- Installation ----------------------------------------------------------------------

let installed = false

/** À appeler une fois connecté : branche les actions, la file, le battement, la reprise. */
export function installTogether(user: User) {
  me = user
  if (installed) return
  installed = true
  onUserAction(() => {
    schedulePush()
  })
  // File modifiée à la main (ajout, retrait, réordonnancement, radio de l'hôte) : partagée.
  usePlayer.subscribe((state, prev) => {
    if (state.queue === prev.queue || applying > 0) return
    const key = queueKey(state.queue.map((item) => item.track.id))
    if (key !== lastQueueKey) schedulePush()
  })
  window.setInterval(heartbeat, HEARTBEAT_MS)
  window.setInterval(driftCheck, DRIFT_CHECK_MS)
  window.setInterval(() => {
    if (useTogether.getState().session) void syncClock()
  }, 60_000)
  loadInvites()
  // Session en cours (rechargement de l'app, reconnexion) : on la reprend.
  void api
    .get<TogetherSession | null>('/api/together')
    .then(async (session) => {
      if (!session) return
      await syncClock()
      // Réponse tardive : ne pas écraser une session créée ou rejointe entre-temps.
      if (!useTogether.getState().session) remember(session)
    })
    .catch(() => undefined)
}

/** Invitations reçues pendant que l'app était fermée ou hors ligne. */
function loadInvites() {
  if (useTogether.getState().session) return
  void api
    .get<{ session_id: string; host: Person }[]>('/api/together/invites')
    .then((invites) => {
      const last = invites.at(-1)
      // Réponse arrivée après avoir rejoint : rien à proposer.
      if (last && !useTogether.getState().session) {
        useTogether.setState({ invite: { sessionId: last.session_id, from: last.host } })
      }
    })
    .catch(() => undefined)
}

/** Flux temps réel reconnecté : des changements ont pu être manqués, on relit la session. */
export function resyncTogether() {
  loadInvites()
  if (!useTogether.getState().session) return
  void api
    .get<TogetherSession | null>('/api/together')
    .then((session) => {
      if (!session) {
        useTogether.setState({ session: null })
        return
      }
      remember(session)
      if (session.updated_by !== me?.id) void apply(session)
    })
    .catch(() => undefined)
}
