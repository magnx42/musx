/**
 * Contrôleur du lecteur : relie le store (ce que l'utilisateur voit et demande), le moteur audio
 * (ce qui sonne), Media Session (écran verrouillé, casque), le comptage des écoutes et la
 * sauvegarde de l'état (locale + serveur).
 *
 * Les composants n'appellent que `player.*` ; jamais le moteur directement.
 */
import { api, request } from '@/lib/api'
import { reportToServer } from '@/lib/clientLog'
import { t } from '@/lib/i18n'
import type { Track } from '@/lib/types'
import { currentTrack, usePlayer, type PersistedPlayer, type PlayerSettings } from '@/stores/player'
import { useEqualizer } from '@/stores/equalizer'
import { toast } from '@/stores/toasts'

import { AudioEngine } from './engine'
import type { MixPlan } from './mixplan'
import { PlayHistory, previousPlacement } from './history'
import { nextIndex, previousAction, RESTART_THRESHOLD_S } from './queue'
import { radioAdvanced, resumeRadio, startContinuation, startRadio, type RadioDeps } from './radio'
import { useRadio } from '@/stores/radio'
import { setRemoteDeps } from './remote'
import { usefulStart } from './transition'

const POSITION_TICK_MS = 250
const SERVER_SYNC_DEBOUNCE_MS = 4000
/** Une écoute compte après 30 s ou la moitié du morceau. */
const PLAY_COUNT_THRESHOLD_S = 30
/** Fenêtre de file envoyée au serveur (l'état complet reste en local). */
const SERVER_QUEUE_BEFORE = 50
const SERVER_QUEUE_AFTER = 250

export interface TransitionDiagnostic {
  at: number
  lateMs: number
  fadeSeconds: number
  type: string
}

export const diagnostics: { transitions: TransitionDiagnostic[] } = { transitions: [] }

let countedTrackUid: string | null = null
const history = new PlayHistory<Track>(typeof localStorage === 'undefined' ? null : localStorage)
let goingBack = false
let errorStreak = 0

const engine = new AudioEngine({
  onAdvance: () => {
    const state = usePlayer.getState()
    const target = nextIndex(state.queue.length, state.index, state.repeat, true)
    if (target !== null) state.setIndex(target)
    const now = currentTrack(usePlayer.getState())
    if (now) history.started(now)
    errorStreak = 0
    syncNext()
    updateMediaSession()
    radioAdvanced()
    maybeContinue()
  },
  onEnded: () => {
    const state = usePlayer.getState()
    state.setPlaying(false)
    state.setPosition(0)
  },
  onPlayingChange: (playing) => {
    usePlayer.getState().setPlaying(playing)
    if (playing) {
      errorStreak = 0
      // iOS oublie les boutons déclarés avant la création du premier lecteur (D-072).
      installMediaSession()
    }
    // Les decks alternent à chaque morceau : on redonne à iOS titre, pochette, état et position à
    // chaque changement, pause comprise (un écran verrouillé resté en arrière se remet à jour).
    updateMediaSession()
    updatePositionState()
  },
  onChainFailed: () => {
    // Le suivant n'a pas démarré (déjà signalé par onError) : on tente celui d'après, sans boucler.
    if (errorStreak >= 3) return
    errorStreak += 1
    void player.next()
  },
  onNetworkLost: (track) => {
    toast.error(
      t(`Connexion perdue : « ${track.title} » en pause`, `Connection lost: “${track.title}” paused`),
    )
  },
  onBlocked: (track) => {
    // iPhone : lecture refusée hors geste. Le morceau est prêt, en pause : un toucher suffit.
    errorStreak = 0
    usePlayer.getState().setPosition(engine.position)
    toast.info(
      t(
        `« ${track.title} » est prêt : touche lecture pour l’écouter`,
        `“${track.title}” is ready: tap play to listen`,
      ),
    )
  },
  onDiagnostic: (message, context) => {
    reportToServer('info', `audio : ${message}`, context)
  },
  onError: (track, message) => {
    toast.error(t(`${track?.title ?? 'Morceau'} : ${message}`, `${track?.title ?? 'Track'}: ${message}`))
    reportToServer('error', `moteur audio : ${message}`, {
      track: track?.id,
      title: track?.title,
      position: Math.round(engine.position * 10) / 10,
    })
    const state = usePlayer.getState()
    // Fichier introuvable (supprimé, réécrit) : on passe au suivant, sans boucler à l'infini.
    if (track && currentTrack(state)?.id === track.id && errorStreak < 3) {
      errorStreak += 1
      void player.next()
    }
  },
  onTransitionFired: (lateBy, plan) => {
    // Chaque transition dans le journal : type, retard du déclencheur, plan (diagnostic automix).
    reportToServer('info', `transition ${plan.type}`, {
      late_ms: Math.round(lateBy * 1000),
      duration: plan.duration,
      beatmatch: plan.beatmatch,
      ratio: plan.tempo_ratio,
      reasons: plan.reasons.slice(0, 4),
    })
    diagnostics.transitions = [
      ...diagnostics.transitions.slice(-49),
      { at: Date.now(), lateMs: Math.round(lateBy * 1000), fadeSeconds: plan.duration, type: plan.type },
    ]
  },
})

// Plans automix déjà calculés par le serveur, par paire et réglages.
const planCache = new Map<string, MixPlan | null>()

function planKey(a: Track, b: Track, s: PlayerSettings): string {
  return `${String(a.id)}>${String(b.id)}:${String(s.maxTransitionSeconds)}:${String(s.crossfadeSeconds)}`
}

/** Adresse du plan d'automix A → B (la même sert au préchargement hors ligne, D-046). */
export function planUrl(a: Pick<Track, 'id'>, b: Pick<Track, 'id'>, s: PlayerSettings): string {
  const params = new URLSearchParams({
    from: String(a.id),
    to: String(b.id),
    max: String(s.maxTransitionSeconds),
    crossfade: String(s.crossfadeSeconds),
  })
  // Lecture par extraits (télé, D-055) : pas de time-stretch, donc pas de beatmatch entre tempos.
  if (engine.bufferPlayback) params.set('stretch', 'false')
  return `/api/mix/plan?${params.toString()}`
}

async function fetchPlan(a: Track, b: Track, s: PlayerSettings): Promise<MixPlan | null> {
  const key = planKey(a, b, s)
  if (planCache.has(key)) return planCache.get(key) ?? null
  try {
    const plan = await api.get<MixPlan>(planUrl(a, b, s))
    planCache.set(key, plan)
    if (planCache.size > 200) planCache.delete(planCache.keys().next().value ?? key)
    return plan
  } catch {
    return null // hors ligne ou pas encore analysé : le moteur retombe sur le crossfade local
  }
}

// Karaoké (D-050) : le moteur reçoit le morceau avec l'adresse de l'instrumental quand le mode
// est actif (karaoke.ts). Mêmes identifiants, même calage : l'automix n'y voit pas de différence.
let engineTrack: (track: Track) => Track = (track) => track
export function setEngineTrackTransform(transform: (track: Track) => Track) {
  engineTrack = transform
}

function syncNext() {
  const state = usePlayer.getState()
  const target = nextIndex(state.queue.length, state.index, state.repeat, true)
  const next = target === null ? null : (state.queue[target]?.track ?? null)
  const current = engine.current
  const settings = state.settings
  if (!next || !current || settings.mode !== 'automix') {
    engine.setNext(next ? engineTrack(next) : null)
    return
  }
  const cached = planCache.get(planKey(current, next, settings))
  engine.setNext(engineTrack(next), cached ?? null)
  if (cached !== undefined) return
  void fetchPlan(current, next, settings).then((plan) => {
    // Toujours la même paire ? (la file a pu changer pendant la requête)
    if (plan && engine.current?.id === current.id) {
      const latest = usePlayer.getState()
      const latestTarget = nextIndex(latest.queue.length, latest.index, latest.repeat, true)
      if (latestTarget !== null && latest.queue[latestTarget]?.track.id === next.id)
        engine.setNext(engineTrack(next), plan)
    }
  })
}

// Télécommande (D-041) : pendant une diffusion sur la télé, les actions partent vers elle au
// lieu de jouer ici. La télé renvoie son état, affiché par le lecteur de ce téléphone.
export interface RemoteCommand {
  command: 'load' | 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek' | 'play-at'
  args?: Record<string, unknown>
}
let remote: ((command: RemoteCommand) => void) | null = null
export function setRemoteControl(handler: ((command: RemoteCommand) => void) | null) {
  remote = handler
  if (handler) {
    engine.pause()
  }
}
export function isRemote(): boolean {
  return remote !== null
}

// Actions explicites de l'utilisateur (lecture, pause, saut, déplacement dans le morceau) :
// l'écoute ensemble les partage aux autres appareils (D-037). Pas les enchaînements automatiques.
const userActionListeners = new Set<() => void>()
export function onUserAction(listener: () => void): () => void {
  userActionListeners.add(listener)
  return () => userActionListeners.delete(listener)
}
function userAction() {
  for (const listener of userActionListeners) listener()
}

/** Écart toléré avec les autres appareils avant de se recaler (écoute ensemble). */
const SYNC_TOLERANCE_S = 0.25

/** Sources qui se « terminent » (à l'inverse d'une radio) : à la fin, on continue (D-052). */
function isCollection(context: string | null): context is string {
  return (
    context !== null &&
    (context === 'favorites' ||
      ['playlist:', 'album:', 'album-yt:', 'artist:', 'mix:'].some((p) => context.startsWith(p)))
  )
}

/** Avant-dernier morceau d'une playlist (ou album, Favoris, mix) : la radio prépare la suite
 * — des sons du même style — pour que l'automix enchaîne sans s'arrêter. */
function maybeContinue() {
  const state = usePlayer.getState()
  if (remote || state.settings.autoplay === false || state.repeat !== 'off') return
  if (!isCollection(state.context) || useRadio.getState().context === state.context) return
  if (state.index < state.queue.length - 2) return
  startContinuation(
    state.context,
    state.queue.map((q) => q.track),
    radioDeps,
  )
}

async function startCurrent(position?: number, autoplay = true) {
  const state = usePlayer.getState()
  const track = currentTrack(state)
  if (!track) return
  countedTrackUid = null
  history.started(track, goingBack)
  await engine.playTrack(engineTrack(track), position, autoplay)
  syncNext()
  updateMediaSession()
  radioAdvanced() // saut manuel : la radio recharge son tampon
  maybeContinue()
}

export const player = {
  /** Lance une liste à partir d'un index (clic sur un morceau). */
  async playTracks(tracks: Track[], startIndex = 0, context: string | null = null) {
    if (!tracks.length) return
    if (remote) {
      usePlayer.getState().setQueue(tracks, startIndex, context)
      const state = usePlayer.getState()
      remote({
        command: 'load',
        args: { tracks: state.queue.map((i) => i.track), index: state.index, position: 0, playing: true },
      })
      return
    }
    engine.ensureContext() // dans le geste utilisateur (iOS)
    usePlayer.getState().setQueue(tracks, startIndex, context)
    // Playlist lancée : ses morceaux échappent à la purge d'un an (D-033).
    const playlist = context?.startsWith('playlist:') ? context.slice('playlist:'.length) : null
    if (playlist) void request(`/api/playlists/${playlist}/played`, { method: 'POST' }).catch(() => undefined)
    await startCurrent()
    userAction()
  },

  /**
   * Bouton lecture d'une source (playlist, Favoris, album) : si c'est elle qui joue, il met en
   * pause / reprend ; sinon il la lance (`load` n'est appelé qu'à ce moment-là).
   */
  async playOrToggle(context: string, load: () => Track[] | Promise<Track[]>, startIndex = 0) {
    if (usePlayer.getState().context === context && (engine.current || remote)) {
      await player.toggle()
      return
    }
    engine.ensureContext() // avant tout await : geste utilisateur (iOS)
    await player.playTracks(await load(), startIndex, context)
  },

  /**
   * Morceau lancé sans contexte (accueil) : il démarre tout de suite, puis la file se remplit
   * de morceaux similaires de la bibliothèque, dans un ordre aléatoire pondéré (« radio »,
   * calculée par le serveur). Si c'est lui qui joue déjà : pause / reprise.
   */
  async playRadio(track: Track) {
    if ((remote ? currentTrack(usePlayer.getState()) : engine.current)?.id === track.id) {
      await player.toggle()
      return
    }
    const context = `radio:${String(track.id)}`
    await player.playTracks([track], 0, context)
    // La suite : suggestions YouTube Music téléchargées et analysées d'avance (voir radio.ts).
    startRadio(context, track, radioDeps)
  },

  /**
   * « Lancer la radio » d'un morceau : lui, puis des sons similaires sans fin (suggestions
   * téléchargées d'avance, enchaînées par l'automix). S'il joue déjà, il continue sans
   * redémarrer : seule la suite de la file est remplacée par la radio.
   */
  async startRadioFrom(track: Track) {
    const state = usePlayer.getState()
    const context = `radio:${String(track.id)}`
    if ((remote ? currentTrack(state) : engine.current)?.id === track.id && state.index >= 0) {
      usePlayer.setState({ queue: state.queue.slice(0, state.index + 1), unshuffled: null, context })
    } else {
      await player.playTracks([track], 0, context)
    }
    startRadio(context, track, radioDeps)
    toast.success(
      t(
        `Radio de « ${track.title} » : des sons similaires vont suivre`,
        `“${track.title}” radio: similar tracks will follow`,
      ),
    )
  },

  /**
   * Analyse terminée pour ce morceau (souvent celui qu'on écoute pour la première fois) : on
   * oublie le plan de repli calculé sans analyse et on redemande le vrai plan d'automix ; le
   * morceau est mis à jour dans la file (tempo, tonalité, niveau). Rien ne change à l'écoute en
   * cours (ni fichier, ni volume) : seule la transition de fin en profite.
   */
  trackAnalyzed(track: Track) {
    for (const key of [...planCache.keys()]) {
      if (key.startsWith(`${String(track.id)}>`) || key.includes(`>${String(track.id)}:`))
        planCache.delete(key)
    }
    const state = usePlayer.getState()
    if (state.queue.some((item) => item.track.id === track.id)) {
      usePlayer.setState({
        queue: state.queue.map((item) => (item.track.id === track.id ? { ...item, track } : item)),
      })
    }
    syncNext()
  },

  /** Bouton lecture d'un morceau : pause / reprise si c'est lui qui joue, sinon lecture. */
  async playTrackOrToggle(tracks: Track[], index: number, context: string | null = null) {
    const track = tracks[index]
    const playingNow = remote ? currentTrack(usePlayer.getState()) : engine.current
    if (track && playingNow?.id === track.id) {
      await player.toggle()
      return
    }
    await player.playTracks(tracks, index, context)
  },

  async playAt(index: number) {
    if (remote) {
      remote({ command: 'play-at', args: { index } })
      return
    }
    engine.ensureContext()
    usePlayer.getState().setIndex(index)
    await startCurrent()
    userAction()
  },

  async toggle() {
    if (remote) {
      remote({ command: 'toggle' })
      return
    }
    const state = usePlayer.getState()
    if (state.playing) {
      engine.pause()
      userAction()
      return
    }
    await player.play()
  },

  async play() {
    if (remote) {
      remote({ command: 'play' })
      return
    }
    engine.ensureContext()
    const state = usePlayer.getState()
    const track = currentTrack(state)
    if (!track) return
    if (engine.current?.id === track.id) {
      await engine.resume()
      userAction()
      return
    }
    // Reprise après rechargement de l'app : on repart de la position sauvegardée.
    const resumeAt = state.position > usefulStart(track) ? state.position : undefined
    await startCurrent(resumeAt)
    userAction()
  },

  pause() {
    if (remote) {
      remote({ command: 'pause' })
      return
    }
    engine.pause()
    userAction()
  },

  async next() {
    if (remote) {
      remote({ command: 'next' })
      return
    }
    const state = usePlayer.getState()
    const target = nextIndex(state.queue.length, state.index, state.repeat, false)
    if (target === null) {
      engine.stop()
      state.setPosition(0)
      userAction()
      return
    }
    state.setIndex(target)
    await startCurrent(undefined, true)
    userAction()
  },

  /**
   * Morceau précédent. `force` (swipe) : toujours le morceau d'avant, jamais « recommencer
   * l'actuel » — ce qu'on a vu glisser à l'écran doit être ce qui se lance.
   */
  async previous(force = false) {
    if (remote) {
      remote({ command: 'previous', args: { force } })
      return
    }
    try {
      await player.previousStep(force)
    } finally {
      userAction()
    }
  },

  /** Corps de `previous` (sans la notification d'action). */
  async previousStep(force: boolean) {
    const state = usePlayer.getState()
    const position = force ? 0 : engine.position
    const action = previousAction(state.index, position, state.queue.length, state.repeat)
    // Morceau réellement joué avant (historique), même si la file a changé depuis.
    const back = position > RESTART_THRESHOLD_S ? null : history.takePrevious()
    if (back) {
      const placement = previousPlacement(
        state.queue.map((item) => item.track.id),
        state.index,
        back.id,
      )
      if (placement.kind === 'jump') state.setIndex(placement.index)
      else state.insertCurrent(back)
      goingBack = true
      try {
        await startCurrent()
      } finally {
        goingBack = false
      }
      return
    }
    if (action.kind === 'restart') {
      const track = currentTrack(state)
      if (track) player.seek(usefulStart(track))
      return
    }
    state.setIndex(action.index)
    await startCurrent()
  },

  /** Aperçu des voisins (swipe) : ce que `next()` et `previous(true)` lanceraient. */
  neighbors(): { previous: Track | null; next: Track | null } {
    const state = usePlayer.getState()
    const target = nextIndex(state.queue.length, state.index, state.repeat, false)
    const previousIndex = previousAction(state.index, 0, state.queue.length, state.repeat)
    return {
      next: target === null ? null : (state.queue[target]?.track ?? null),
      previous:
        history.peekPrevious() ??
        (previousIndex.kind === 'jump' ? (state.queue[previousIndex.index]?.track ?? null) : null),
    }
  },

  seek(seconds: number) {
    if (remote) {
      usePlayer.getState().setPosition(seconds)
      remote({ command: 'seek', args: { position: seconds } })
      return
    }
    engine.seek(seconds)
    usePlayer.getState().setPosition(seconds)
    userAction()
  },

  /**
   * Écouter ensemble (D-037) : se caler sur l'état partagé. Un morceau déjà en cours n'est pas
   * relancé (seulement recalé s'il s'écarte de plus de 250 ms) ; rien ne bouge pendant une
   * transition d'automix (les deux appareils exécutent le même plan, au même moment).
   */
  async syncTo(target: { tracks: Track[]; index: number; position: number; playing: boolean }) {
    const state = usePlayer.getState()
    const track = target.tracks[target.index]
    if (!track) {
      engine.pause()
      return
    }
    const ids = state.queue.map((item) => item.track.id)
    const sameQueue = ids.length === target.tracks.length && ids.every((id, i) => id === target.tracks[i]?.id)
    if (!sameQueue) state.replaceQueue(target.tracks, target.index, 'ensemble')
    else if (state.index !== target.index) state.setIndex(target.index)
    if (engine.current?.id !== track.id) {
      if (engine.mixing && engine.current && target.tracks[target.index - 1]?.id === engine.current.id) {
        return // la transition vers ce morceau est déjà en route ici aussi
      }
      engine.ensureContext()
      await startCurrent(target.position, target.playing)
      return
    }
    if (!engine.mixing && Math.abs(engine.position - target.position) > SYNC_TOLERANCE_S) {
      engine.seek(target.position)
      usePlayer.getState().setPosition(target.position)
    }
    if (target.playing && !engine.playing) await engine.resume()
    else if (!target.playing && engine.playing) engine.pause()
  },

  diagnostics() {
    return engine.diagnostics()
  },

  /** Télé : lecture par extraits via Web Audio, l'élément <audio> n'y marchant pas (D-055). */
  useBufferPlayback() {
    engine.useBufferPlayback()
  },

  /** À appeler dans le geste de l'utilisateur, avant tout await (iOS, Chrome) : débloque l'audio. */
  unlockAudio() {
    engine.ensureContext()
    // Joue un silence sur les deux lecteurs dans ce geste : certains navigateurs (iOS, télés)
    // refusent ensuite play() hors geste, alors que la lecture viendra d'une commande à distance.
    engine.unlock()
  },

  /** Recharge le morceau en cours à la même position (version karaoké ↔ originale). */
  async reloadCurrent() {
    if (remote || !engine.current) return
    const playing = engine.playing
    await startCurrent(engine.position, playing)
  },

  /** Où en est vraiment la lecture (moteur), pour la partager. */
  get mixing(): boolean {
    return engine.mixing
  },

  get playing(): boolean {
    return engine.playing
  },

  seekBy(delta: number) {
    const from = remote ? usePlayer.getState().position : engine.position
    player.seek(Math.max(0, from + delta))
  },

  get position(): number {
    return engine.position
  },

  /** Gains réellement appliqués par l'égaliseur (tests e2e). */
  get equalizerState(): { gains: number[]; preamp: number } | null {
    return engine.equalizerState
  },

  get audioContext(): AudioContext | null {
    return engine.audioContext
  },

  debug() {
    return engine.debug()
  },

  get masterNode(): GainNode | null {
    return engine.masterNode
  },

  benchTaps() {
    return engine.benchTaps()
  },
}

// --- Media Session : écran verrouillé, Centre de contrôle, casque Bluetooth --------------------

function updateMediaSession() {
  if (!('mediaSession' in navigator)) return
  const track = currentTrack(usePlayer.getState())
  if (!track) {
    navigator.mediaSession.metadata = null
    return
  }
  // Écran verrouillé / centre de contrôle : la grande pochette.
  const art = track.cover_large_url ?? track.cover_url
  const cover = art ? new URL(art, location.origin).href : undefined
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: track.album ?? '',
    artwork: cover ? [{ src: cover, sizes: '1200x1200', type: 'image/jpeg' }] : [],
  })
}

function updatePositionState() {
  if (!('mediaSession' in navigator)) return
  const state = usePlayer.getState()
  // Redonné à chaque passage : WebKit le repasse seul à « paused » quand un deck se libère.
  navigator.mediaSession.playbackState = state.playing && !remote ? 'playing' : 'paused'
  const track = currentTrack(state)
  if (!track || !engine.current) return
  try {
    navigator.mediaSession.setPositionState({
      duration: track.duration_s,
      position: Math.min(engine.position, track.duration_s),
      playbackRate: 1,
    })
  } catch {
    // position hors bornes pendant un changement de morceau
  }
}

/**
 * Boutons de l'écran verrouillé. À redéclarer à chaque lecture : WebKit ne transmet « suivant » et
 * « précédent » au système que si un lecteur audio existe déjà. Déclarés seulement au démarrage de
 * l'app, ils restaient grisés (D-072).
 */
function installMediaSession() {
  if (!('mediaSession' in navigator)) return
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ['play', () => void player.play()],
    [
      'pause',
      () => {
        player.pause()
      },
    ],
    ['previoustrack', () => void player.previous()],
    ['nexttrack', () => void player.next()],
    // Pas de `seekbackward` / `seekforward` : iOS remplaçait précédent / suivant par des sauts de
    // quelques secondes. Le curseur de l'écran verrouillé (`seekto`) suffit pour se déplacer.
    [
      'seekto',
      (d) => {
        if (d.seekTime !== undefined) player.seek(d.seekTime)
      },
    ],
    [
      'stop',
      () => {
        player.pause()
      },
    ],
  ]
  for (const [action, handler] of handlers) {
    try {
      navigator.mediaSession.setActionHandler(action, (details) => {
        // Commandes de l'écran verrouillé, du casque ou de la voiture : tracées (diagnostic iOS).
        reportToServer('info', `commande système : ${action}`, {
          hidden: document.visibilityState === 'hidden',
          playing: usePlayer.getState().playing,
          context: player.audioContext?.state ?? 'absent',
        })
        handler(details)
      })
    } catch {
      // action non supportée par ce navigateur
    }
  }
}

// --- Sauvegarde de l'état ----------------------------------------------------------------------

function snapshotForServer(): PersistedPlayer {
  const s = usePlayer.getState()
  const from = Math.max(0, s.index - SERVER_QUEUE_BEFORE)
  return {
    queue: s.queue.slice(from, s.index + SERVER_QUEUE_AFTER),
    index: s.index - from,
    unshuffled: null,
    shuffle: s.shuffle,
    repeat: s.repeat,
    position: engine.current ? engine.position : s.position,
    volume: s.volume,
    muted: s.muted,
    settings: s.settings,
    savedAt: s.savedAt,
  }
}

let syncTimer: number | undefined

// Télé (D-041) : elle attend les commandes du téléphone ; elle ne reprend ni n'écrase l'état
// de lecture enregistré du compte (sinon la reprise du téléphone serait perdue).
let serverSync = true
export function setServerSync(on: boolean) {
  serverSync = on
}

function scheduleServerSync() {
  if (!serverSync) return
  window.clearTimeout(syncTimer)
  syncTimer = window.setTimeout(() => {
    void request('/api/player/state', {
      method: 'PUT',
      body: JSON.stringify({ state: snapshotForServer() }),
    }).catch(() => undefined)
  }, SERVER_SYNC_DEBOUNCE_MS)
}

async function restoreFromServer() {
  // Si l'utilisateur agit pendant la requête (il lance un morceau), son geste prime : on
  // n'écrase jamais une action fraîche par un état plus ancien venu du serveur.
  const savedAtBefore = usePlayer.getState().savedAt
  try {
    const remote = await api.get<{ state: Partial<PersistedPlayer> }>('/api/player/state')
    const snapshot = remote.state
    const local = usePlayer.getState()
    if (local.savedAt !== savedAtBefore || local.playing || engine.current) return
    if (snapshot.queue && (snapshot.savedAt ?? 0) > local.savedAt) {
      local.hydrate({ ...snapshotForServer(), ...snapshot })
    }
  } catch {
    // hors ligne ou session expirée : l'état local suffit
  }
}

// --- Boucle de position, comptage des écoutes ------------------------------------------------

function tick() {
  const state = usePlayer.getState()
  // Télécommande : la position vient de la télé (cast.ts), pas du moteur local à l'arrêt.
  if (!state.playing || !engine.current || remote) return
  const position = engine.position
  state.setPosition(position)
  const item = state.queue[state.index]
  if (item && countedTrackUid !== item.uid) {
    const threshold = Math.min(PLAY_COUNT_THRESHOLD_S, item.track.duration_s / 2)
    if (position - usefulStart(item.track) >= threshold) {
      countedTrackUid = item.uid
      // Décalage horaire de l'appareil : le bilan de l'année situe l'écoute dans la journée.
      const body = JSON.stringify({ utc_offset_min: -new Date().getTimezoneOffset() })
      void request(`/api/tracks/${item.track.id}/played`, { method: 'POST', body }).catch(() => undefined)
    }
  }
}

let initialized = false

// Dev et banc d'essai : accès au lecteur depuis la console / Playwright (absent du build de prod).
if (import.meta.env.DEV || import.meta.env.MODE === 'bench') {
  ;(window as unknown as { __musix: unknown }).__musix = { player }
}

// Rechargement à chaud (dev) : Vite remplace ce module dans la page ouverte et crée un nouveau
// moteur. Sans ceci, l'ancien continuerait de jouer, hors de contrôle (pause sans effet,
// « reprendre » qui lance une seconde lecture décalée). On le coupe et on libère son contexte.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    engine.dispose()
    usePlayer.getState().setPlaying(false)
  })
  // Le cœur audio ne se patche pas à chaud : rechargement complet, état repris depuis le stockage.
  import.meta.hot.accept(() => {
    window.location.reload()
  })
}

/** Ce dont la radio a besoin du lecteur (voir radio.ts). */
const radioDeps: RadioDeps = {
  // En diffusion (télé, écoute à deux), le moteur d'ici ne joue rien : le morceau en cours et sa
  // position sont ceux de la file, tenue à jour par l'appareil qui joue. Sinon la radio croyait
  // ne rien entendre et ne cherchait plus de suggestions.
  current: () => (remote ? currentTrack(usePlayer.getState()) : engine.current),
  position: () => (remote ? usePlayer.getState().position : engine.position),
  // Suggestion touchée : juste après le morceau en cours, puis on y passe (transition normale).
  playNext: async (track) => {
    usePlayer.getState().insertNext([track])
    await player.next()
  },
}

// Sons pas encore téléchargés (recherche, recommandations) : lus « sans contexte » = radio.
setRemoteDeps({
  prime: () => {
    engine.unlock()
  },
  play: (track) => player.playRadio(track),
  radio: (track) => player.startRadioFrom(track),
})

/** À appeler une fois, après connexion. */
export function initPlayer(): () => void {
  if (initialized) return () => undefined
  initialized = true
  installMediaSession()
  updateMediaSession()
  if (serverSync) void restoreFromServer()
  // Rechargement (ou PWA relancée par iOS) : la radio reprend où elle en était.
  resumeRadio(radioDeps)

  const state = usePlayer.getState()
  engine.setSettings(state.settings)
  engine.setNormalize(state.settings.normalize !== false)
  // Téléphone : pas de curseur de volume dans l'app, donc toujours 100 % ; on dose avec les
  // boutons du téléphone. Avant, un volume réglé sur ordinateur (synchronisé) ou les 90 % par
  // défaut s'appliquaient sans qu'on puisse les changer (D-067).
  const narrow = window.matchMedia('(max-width: 767px)')
  const applyVolume = () => {
    const s = usePlayer.getState()
    if (narrow.matches) engine.setVolume(1, false)
    else engine.setVolume(s.volume, s.muted)
  }
  applyVolume()
  narrow.addEventListener('change', applyVolume)
  engine.setEqualizer(useEqualizer.getState().gains)
  engine.setBoost(useEqualizer.getState().boostDb)
  const unsubscribeEq = useEqualizer.subscribe((next, prev) => {
    if (next.gains !== prev.gains) engine.setEqualizer(next.gains)
    if (next.boostDb !== prev.boostDb) engine.setBoost(next.boostDb)
  })

  const unsubscribe = usePlayer.subscribe((next, prev) => {
    if (next.settings !== prev.settings) {
      engine.setSettings(next.settings)
      if (next.settings.normalize !== prev.settings.normalize)
        engine.setNormalize(next.settings.normalize !== false)
    }
    if (next.volume !== prev.volume || next.muted !== prev.muted) applyVolume()
    if (next.queue !== prev.queue || next.repeat !== prev.repeat || next.index !== prev.index) {
      if (engine.current && !remote) syncNext()
    }
    if (next.savedAt !== prev.savedAt) scheduleServerSync()
  })

  const interval = window.setInterval(tick, POSITION_TICK_MS)
  const mediaInterval = window.setInterval(updatePositionState, 1000)
  const onHide = () => {
    // Fermeture / passage en arrière-plan : on fige la position et on synchronise.
    if (engine.current && !remote) usePlayer.getState().setPosition(engine.position)
    usePlayer.setState({ savedAt: Date.now() })
  }
  window.addEventListener('pagehide', onHide)
  document.addEventListener('visibilitychange', onHide)

  return () => {
    unsubscribe()
    unsubscribeEq()
    window.clearInterval(interval)
    window.clearInterval(mediaInterval)
    window.removeEventListener('pagehide', onHide)
    narrow.removeEventListener('change', applyVolume)
    document.removeEventListener('visibilitychange', onHide)
    initialized = false
  }
}
