/**
 * musX sur la télé (D-041). Deux rôles :
 *
 * - **Télé** (page /tv) : joue le son avec le moteur habituel (automix compris), exécute les
 *   commandes reçues et renvoie son état (morceau, lecture, position, paroles) toutes les 3 s et
 *   à chaque changement.
 * - **Téléphone** (télécommande) : ses actions partent vers la télé (setRemoteControl) ; son
 *   lecteur affiche l'état de la télé, la position avancée localement entre deux états.
 *
 * Tout passe par le flux temps réel du compte (SSE) : `cast-command` vers la télé visée,
 * `cast-state` vers les autres appareils.
 */
import { create } from 'zustand'

import { player, setRemoteControl, type RemoteCommand } from '@/audio/controller'
import { api, request } from '@/lib/api'
import { reportToServer } from '@/lib/clientLog'
import { t } from '@/lib/i18n'
import type { Track } from '@/lib/types'
import { currentTrack, usePlayer } from '@/stores/player'
import { toast } from '@/stores/toasts'

export type TvView = 'cover' | 'lyrics' | 'karaoke' | 'queue'

export interface CastDevice {
  device_id: string
  name: string
  online: boolean
}

interface CastState {
  /** Téléphone : télé pilotée. */
  target: { deviceId: string; name: string } | null
  /** Télé : affichage demandé par la télécommande. */
  view: TvView
}

export const useCast = create<CastState>(() => ({ target: null, view: 'cover' }))

interface TvState {
  track_ids: number[]
  tracks?: Track[]
  index: number
  playing: boolean
  position: number
  view: TvView
  volume: number
  sent_at: number
}

type CastCommand =
  | RemoteCommand
  | { command: 'set-queue' | 'volume' | 'lyrics' | 'view' | 'stop'; args?: Record<string, unknown> }

const tracksById = new Map<number, Track>()
let viewChangedAt = 0
let queueChangedAt = 0
let applying = 0
let lastQueueKey = ''
const key = (ids: number[]) => ids.join(',')

function send(command: CastCommand) {
  const target = useCast.getState().target
  if (!target) return
  void request('/api/cast/command', {
    method: 'POST',
    body: JSON.stringify({ device_id: target.deviceId, command: command.command, args: command.args ?? {} }),
  }).catch(() => {
    toast.error(t(`${target.name} ne répond plus`, `${target.name} is not responding`))
  })
}

// --- Téléphone : télécommande ----------------------------------------------------------------

let remoteTimer: number | undefined
let lastTv: TvState | null = null
let lastTvAt = 0

/** Lance la diffusion : la télé reprend exactement où en est ce téléphone. */
export function startCasting(device: CastDevice) {
  const state = usePlayer.getState()
  const tracks = state.queue.map((i) => i.track)
  useCast.setState({ target: { deviceId: device.device_id, name: device.name } })
  lastQueueKey = key(tracks.map((t) => t.id))
  setRemoteControl((command) => {
    // « Bascule » → lecture ou pause explicite d'après l'état affiché (celui de la télé) : une
    // bascule envoyée deux fois, ou pendant un chargement, inversait l'état attendu.
    if (command.command === 'toggle') {
      send({ command: usePlayer.getState().playing ? 'pause' : 'play' })
      return
    }
    send(command)
  })
  if (tracks.length) {
    send({
      command: 'load',
      args: { tracks, index: state.index, position: player.position, playing: state.playing },
    })
  }
  window.clearInterval(remoteTimer)
  // Entre deux états de la télé, la barre de progression avance ici.
  remoteTimer = window.setInterval(() => {
    if (!lastTv?.playing || applying) return
    usePlayer.getState().setPosition(lastTv.position + (Date.now() - lastTvAt) / 1000)
  }, 250)
  reportToServer('info', 'diffusion démarrée', { device: device.name })
}

/** Arrête : la lecture revient sur ce téléphone, au même endroit (en pause). */
export function stopCasting(resumeHere = true) {
  const target = useCast.getState().target
  if (!target) return
  send({ command: 'stop' })
  setRemoteControl(null)
  window.clearInterval(remoteTimer)
  useCast.setState({ target: null })
  const state = usePlayer.getState()
  if (resumeHere && lastTv) {
    void player.syncTo({
      tracks: state.queue.map((i) => i.track),
      index: state.index,
      position: state.position,
      playing: false,
    })
  }
  lastTv = null
}

export function castView(view: TvView) {
  viewChangedAt = Date.now()
  send({ command: 'view', args: { view } })
}

/** État reçu de la télé : affiché par le lecteur de ce téléphone. */
export function receiveTvState(deviceId: string, state: TvState) {
  const target = useCast.getState().target
  if (!target || target.deviceId !== deviceId) return
  for (const track of state.tracks ?? []) tracksById.set(track.id, track)
  lastTv = state
  lastTvAt = Date.now()
  const tracks = state.track_ids.map((id) => tracksById.get(id))
  applying += 1
  try {
    const store = usePlayer.getState()
    // File changée ici il y a peu (ajout, radio) : la télé ne l'a peut-être pas encore reçue ;
    // reprendre son ancienne file effaçait les morceaux ajoutés (« À suivre » vide).
    const queueFresh = Date.now() - queueChangedAt < 5000
    if (
      !queueFresh &&
      tracks.every((t) => t !== undefined) &&
      key(state.track_ids) !== key(store.queue.map((i) => i.track.id))
    ) {
      lastQueueKey = key(state.track_ids)
      store.replaceQueue(tracks, state.index, store.context)
    } else if (!queueFresh && store.index !== state.index) {
      store.setIndex(state.index)
    }
    usePlayer.getState().setPlaying(state.playing)
    usePlayer.getState().setPosition(state.position)
    // Affichage choisi ici il y a peu : la télé ne l'a peut-être pas encore appliqué.
    if (Date.now() - viewChangedAt > 5000) useCast.setState({ view: state.view })
  } finally {
    applying -= 1
  }
}

// --- Télé : récepteur ------------------------------------------------------------------------

let deviceId = ''
let reportTimer: number | undefined

export function tvDeviceId(): string {
  const stored = localStorage.getItem('musx-tv-device')
  if (stored) return stored
  // getRandomValues et non randomUUID : ce dernier n'existe qu'en contexte sécurisé (HTTPS), et
  // une télé ouvre souvent l'app en http par le Wi-Fi (erreur constatée sur une vraie télé).
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  const id = `tv-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
  localStorage.setItem('musx-tv-device', id)
  return id
}

let reportedQueueKey = ''

function report() {
  if (!deviceId) return
  const state = usePlayer.getState()
  const ids = state.queue.map((i) => i.track.id)
  const queueChanged = key(ids) !== reportedQueueKey
  reportedQueueKey = key(ids)
  const body: TvState = {
    track_ids: ids,
    ...(queueChanged ? { tracks: state.queue.map((i) => i.track) } : {}),
    index: state.index,
    playing: player.playing,
    position: player.position,
    view: useCast.getState().view,
    volume: state.volume,
    sent_at: Date.now(),
  }
  void request('/api/cast/state', {
    method: 'PUT',
    body: JSON.stringify({ device_id: deviceId, state: body }),
  }).catch(() => undefined)
}

let reportSoon: number | undefined
function scheduleReport() {
  window.clearTimeout(reportSoon)
  reportSoon = window.setTimeout(report, 150)
}

/** La télé se signale et commence à rendre compte de son état. */
export function startReceiver(name: string): () => void {
  deviceId = tvDeviceId()
  const register = () =>
    request('/api/cast/devices', {
      method: 'POST',
      body: JSON.stringify({ device_id: deviceId, name }),
    }).catch(() => undefined)
  void register()
  const heartbeat = window.setInterval(() => void register(), 20_000)
  reportTimer = window.setInterval(report, 3000)
  // Alerte au journal du serveur si la télé croit jouer mais que le son n'avance plus (D-055).
  let lastTime = -1
  const diagnostics = window.setInterval(() => {
    const time = player.position
    if (player.playing && Math.abs(time - lastTime) < 0.5) {
      reportToServer('warning', 'télé : lecture bloquée', player.diagnostics())
    }
    lastTime = time
  }, 10_000)
  const unsubscribe = usePlayer.subscribe((next, prev) => {
    if (next.index !== prev.index || next.playing !== prev.playing || next.queue !== prev.queue)
      scheduleReport()
  })
  return () => {
    window.clearInterval(heartbeat)
    window.clearInterval(diagnostics)
    window.clearInterval(reportTimer)
    unsubscribe()
    deviceId = ''
  }
}

// Une commande à la fois, dans l'ordre d'arrivée : « charger » puis « lecture » arrivant
// presque ensemble s'annulaient (play() interrompu par pause(), constaté sur une vraie télé).
let commands: Promise<void> = Promise.resolve()

/** Commande reçue (flux temps réel) : exécutée, à son tour, si elle vise cette télé. */
export function receiveCommand(
  target: string,
  command: CastCommand['command'],
  args: Record<string, unknown>,
): Promise<void> {
  if (!deviceId || target !== deviceId) return Promise.resolve()
  // Affichage et volume : tout de suite, sans attendre une commande de lecture en cours.
  if (command === 'view' || command === 'lyrics' || command === 'volume') return runCommand(command, args)
  // Les autres à la suite ; une commande bloquée (réseau) ne retient pas les suivantes plus de 15 s.
  commands = commands.then(() =>
    Promise.race([
      runCommand(command, args),
      new Promise<void>((resolve) => window.setTimeout(resolve, 15_000)),
    ]),
  )
  return commands
}

async function runCommand(command: CastCommand['command'], args: Record<string, unknown>) {
  try {
    switch (command) {
      case 'load':
      case 'set-queue': {
        const tracks = (args.tracks as Track[] | undefined) ?? []
        if (!tracks.length) break
        const index = Number(args.index ?? 0)
        // File modifiée sur la télécommande (ajout, radio…) sans changer de morceau : la télé garde
        // SA position. Celle du téléphone, en retard, la faisait reculer (retour en arrière audible).
        const sameTrack =
          command === 'set-queue' && tracks[index]?.id === currentTrack(usePlayer.getState())?.id
        await player.syncTo({
          tracks,
          index,
          position: sameTrack ? player.position : Number(args.position ?? 0),
          playing: command === 'load' ? Boolean(args.playing ?? true) : player.playing,
        })
        break
      }
      case 'play':
        await player.play()
        break
      case 'pause':
        player.pause()
        break
      case 'toggle':
        await player.toggle()
        break
      case 'next':
        await player.next()
        break
      case 'previous':
        await player.previous(Boolean(args.force))
        break
      case 'seek':
        player.seek(Number(args.position ?? 0))
        break
      case 'play-at':
        await player.playAt(Number(args.index ?? 0))
        break
      case 'volume':
        usePlayer.getState().setVolume(Math.max(0, Math.min(1, Number(args.volume ?? 1))))
        break
      case 'lyrics':
        useCast.setState({ view: args.on ? 'lyrics' : 'cover' })
        break
      case 'view':
        useCast.setState({ view: (args.view as TvView | undefined) ?? 'cover' })
        break
      case 'stop':
        player.pause()
        break
    }
  } catch (error) {
    reportToServer('error', `télé : commande ${command} en échec`, { error: String(error) })
  }
  scheduleReport()
}

// --- Téléphone : file modifiée à la main pendant la diffusion -------------------------------

usePlayer.subscribe((next, prev) => {
  if (!useCast.getState().target || applying > 0 || next.queue === prev.queue) return
  const ids = next.queue.map((i) => i.track.id)
  if (key(ids) === lastQueueKey) return
  lastQueueKey = key(ids)
  queueChangedAt = Date.now()
  send({
    command: 'set-queue',
    args: { tracks: next.queue.map((i) => i.track), index: next.index, position: next.position },
  })
})

// Volume réglé sur le téléphone pendant la diffusion : c'est celui de la télé.
usePlayer.subscribe((next, prev) => {
  if (!useCast.getState().target || applying > 0 || next.volume === prev.volume) return
  send({ command: 'volume', args: { volume: next.volume } })
})

export async function listDevices(): Promise<CastDevice[]> {
  return api.get<CastDevice[]>('/api/cast/devices')
}

export async function claimCode(code: string): Promise<void> {
  await api.post('/api/cast/claim', { code })
}
