import { t } from '@/lib/i18n'
import type { Track } from '@/lib/types'

import { Deck, isNotAllowed } from './deck'
import { EQ_BANDS, EQ_PEAKING_Q, FLAT, preampDb, type EqGains } from './equalizer'
import {
  expectedBPosition,
  gridRate,
  localPlan,
  nextBarAfter,
  median,
  phaseCorrectedRate,
  planAfterSeek,
  scheduleAutomation,
  type MixPlan,
} from './mixplan'
import { scheduleAt, type Scheduled } from './scheduler'
import {
  chooseSide,
  clampToSide,
  detectEngine,
  profileFor,
  type RateSide,
  type StretchEngine,
} from './stretch'
import { usefulEnd, usefulStart, type TransitionSettings } from './transition'

export interface EngineEvents {
  /** Le morceau suivant a pris la main (transition automatique). */
  onAdvance: (track: Track) => void
  /** Fin du dernier morceau, rien à enchaîner. */
  onEnded: () => void
  onPlayingChange: (playing: boolean) => void
  onError: (track: Track | null, message: string) => void
  /** Retard du déclencheur de transition (diagnostic, affiché par le mode debug). */
  onTransitionFired?: (lateBySeconds: number, plan: MixPlan) => void
  /** Connexion perdue trop longtemps : la lecture s'est mise en pause (on ne saute pas le morceau). */
  onNetworkLost?: (track: Track) => void
  /** Ce que le système fait à la lecture (iOS : interruption, pause imposée), pour le journal. */
  onDiagnostic?: (message: string, context: Record<string, unknown>) => void
  /**
   * Lecture refusée par le navigateur faute de geste (iOS : `NotAllowedError`). Le morceau reste
   * chargé, en pause : un toucher sur lecture le relance. Ce n'est pas un fichier cassé.
   */
  onBlocked?: (track: Track) => void
  /** Morceau fini, mais le suivant n'a pas pu démarrer : plus rien ne joue. */
  onChainFailed?: () => void
}

/** Instantané pour le mode debug mix. */
export interface EngineDebug {
  plan: MixPlan | null
  /** Plan de la transition en cours (null hors transition). */
  active: MixPlan | null
  transitionStart: number | null
  contextTime: number
  aTrack: Track | null
  bTrack: Track | null
  aPosition: number
  bPosition: number
  /** Écart de phase filtré (ms, positif = B en avance), pendant un beatmatch. */
  phaseErrorMs: number | null
  bRate: number
  aRate: number
  lateMs: number | null
  /** Index (0/1) des decks de A et B (banc d'essai : quel enregistrement isolé est lequel). */
  aDeckIndex: number
  bDeckIndex: number
  /** Moteur de time-stretch détecté (latence compensée, vitesse continue ou figée). */
  stretch: StretchEngine
}

const SKIP_FADE_S = 0.06
const START_FADE_S = 0.03
const SEEK_MUTE_S = 0.02
const SEEK_TIMEOUT_MS = 3000
/** Pré-lecture de B (muet) avant la transition : la correction de phase converge avant qu'il
 * ne soit audible. Limitée par la place disponible avant son point d'entrée. */
const PREROLL_S = 1.5
const PHASE_TICK_MS = 40
const PHASE_WINDOW = 7
/** Safari : écart de phase au-delà duquel le mix beatmatché se replie en echo out (D-047). */
const FIXED_RATE_MAX_PHASE_ERROR_S = 0.04
/** Étirement cumulé maximal (Safari : A garde la vitesse du mix précédent). Au-delà, fondu simple. */
const MAX_CHAINED_STRETCH = 0.12
/** Contexte audio interrompu (iOS) : délai laissé à `resume()` avant de passer en pause franche. */
const RESUME_GRACE_MS = 1500
/** Délai avant de retenter le déverrouillage d'un deck (au-delà, c'est un nouveau geste). */
const UNLOCK_RETRY_MS = 300
/** Surveillance de la lecture : contexte audio, lecture bloquée faute de données. */
const WATCHDOG_MS = 2000
/** Position immobile alors qu'on joue (réseau coupé, sans erreur) : on recharge après ce délai. */
const STALL_LIMIT_MS = 8000
/** Après une interruption (appel, alarme), reprise automatique si elle se termine dans ce délai. */
const INTERRUPTION_RESUME_MS = 30 * 60_000
/** Reprises après une coupure réseau : délais croissants, puis pause. */
const NETWORK_RETRY_MS = [1500, 3000, 6000, 10_000, 15_000, 20_000]

interface RunningTransition {
  plan: MixPlan
  t0: number
  a: Deck
  b: Deck
  /** Durées réelles = durées du plan × scale (A joué à la vitesse 1/scale). */
  scale: number
}

/**
 * Moteur à deux decks. Toute la planification se fait sur l'horloge `AudioContext.currentTime`
 * (jamais sur setTimeout), ce qui tient écran verrouillé (spike S1).
 *
 * Une transition = un plan (serveur en automix, local sinon) : à l'instant T0, A est à `a_start`
 * et B à `b_start` ; B joue à `tempo_ratio` ; les automations des deux decks partent de T0.
 */
export class AudioEngine {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private output: AudioNode | null = null
  /** Incrémenté à chaque transition : invalide les repositionnements de B encore en attente. */
  private transitionToken = 0
  private decks: [Deck, Deck] | null = null
  private activeIndex: 0 | 1 = 0
  private nextTrack: Track | null = null
  private nextPlan: MixPlan | null = null
  private prepared: Promise<void> | null = null
  private armed: Scheduled | null = null
  private fading: { deck: Deck; until: number; cleanup: Scheduled } | null = null
  private running: RunningTransition | null = null
  private phaseLoop: number | undefined
  private tempoReturn: number | undefined
  private phaseErrors: number[] = []
  private generation = 0
  private seekGeneration = 0
  private lastLateMs: number | null = null
  private settings: TransitionSettings = { mode: 'crossfade', crossfadeSeconds: 6, maxTransitionSeconds: 12 }
  /** Comportement mesuré du time-stretch de ce navigateur (D-047). */
  private stretch = profileFor(detectEngine(navigator.userAgent, navigator.maxTouchPoints))
  private volume = 1
  private muted = false
  /** Égaliseur de l'appareil (D-063) : master → bandes → préampli → limiteur. */
  private eqGains: EqGains = [...FLAT]
  private eqNodes: BiquadFilterNode[] = []
  private eqPreamp: GainNode | null = null
  /** Booster de volume (D-068), ajouté au préampli de l'égaliseur, avant le limiteur. */
  private boostDb = 0
  /**
   * Ce que l'utilisateur a demandé (lecture ou pause), indépendamment de ce que fait le système.
   * Sert à reconnaître une pause imposée par iOS (appel, Siri, GPS, sortie Bluetooth changée).
   */
  private wantPlaying = false
  /**
   * Pause imposée par le système (appel, alarme, Siri) : la musique reprend seule quand iOS rend
   * le son. Effacé par toute action de l'utilisateur.
   */
  private interrupted: { since: number } | null = null
  /** Contexte audio qu'iOS n'a pas voulu relancer : le prochain geste le reconstruit. */
  private contextStuck = false
  /** Dernière demande lecture / pause : une reprise encore en attente ne doit pas l'écraser. */
  private intent = 0
  /** Transition lancée, en attente du chargement de B (réseau lent). */
  private transitionPending = false
  /** Incrémenté par toute interruption (pause, seek, saut) : annule un enchaînement en attente. */
  private interruptions = 0
  /** `playTrack` en cours de chargement (sa génération) : l'élément est arrêté, c'est normal. */
  private launching: number | null = null
  /** Lecture demandée mais élément arrêté, constaté au passage précédent du chien de garde. */
  private silentSince: number | null = null
  private recovery: { trackId: number; attempt: number; timer: number | undefined } | null = null
  private watchdog: number | undefined
  private stall: { position: number; since: number } | null = null
  private readonly events: EngineEvents

  constructor(events: EngineEvents) {
    this.events = events
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        // Réseau revenu : la reprise en attente part tout de suite.
        if (this.recovery) this.retryNow()
      })
    }
  }

  /**
   * À appeler dans un geste utilisateur (iOS n'autorise l'audio qu'ainsi). Un son lancé plus tard
   * que le geste (le temps de charger ou de télécharger un morceau, un enchaînement) n'est accepté
   * que sur un élément déjà lancé dans un geste.
   */
  unlock() {
    this.ensureContext()
  }

  /**
   * Déverrouille, dans le geste en cours, chaque deck pas encore autorisé. Avant, un deck qui
   * contenait déjà un morceau était supposé autorisé : faux s'il avait été chargé hors geste
   * (reprise de l'app, morceau suivant, contexte reconstruit). Il restait alors bloqué pour
   * toujours, et chaque lecture finissait en « NotAllowedError ».
   *
   * Le deck en cours, s'il contient un morceau en pause, est laissé à `resume()` : son `play()`
   * le déverrouille. Enchaîner play(), pause(), play() dessus figeait parfois WebKit après
   * quelques dixièmes de seconde. `withActive` : un autre morceau est lancé, il ne reprendra pas.
   */
  private unlockDecks(report: boolean, withActive = false) {
    for (const deck of this.decks ?? []) {
      if (!withActive && deck === this.active && deck.track && deck.element.paused) continue
      const element = deck.element
      if (!element.paused) {
        deck.unlocked = true // il joue : il a forcément été autorisé
        continue
      }
      if (deck.unlocked) continue
      // Un même geste passe plusieurs fois ici (contexte, puis lancement) : une seule tentative.
      // Recharger le silence juste avant le vrai morceau pouvait figer WebKit à 0:00.
      const now = performance.now()
      if (now - deck.unlockTriedAt < UNLOCK_RETRY_MS) continue
      deck.unlockTriedAt = now
      const label = element.dataset.deck ?? '?'
      if (element.src && !isSilent(element.src)) {
        // Morceau déjà chargé (préchargé, ou en pause) : un play() dans le geste suffit à lever
        // le verrou d'iOS ; pause() aussitôt, avant qu'un seul échantillon ne sorte. Son rétabli
        // d'abord : muet, play() est toujours accepté et ne prouverait rien.
        deck.setVisibleToSystem(true)
        void element
          .play()
          .then(() => {
            deck.unlocked = true
          })
          .catch((error: unknown) => {
            if (isNotAllowed(error)) {
              if (report) this.diagnostic('déverrouillage refusé', { deck: label })
            } else deck.unlocked = true // AbortError : la pause l'a coupé, le verrou est levé
          })
        element.pause()
        deck.setVisibleToSystem(deck === this.active)
        continue
      }
      deck.setVisibleToSystem(true)
      element.src = silentWav()
      void element
        .play()
        .then(() => {
          deck.unlocked = true
          // Un vrai morceau a pu prendre l'élément entre-temps : ne surtout pas le couper.
          if (isSilent(element.src)) {
            element.pause()
            deck.setVisibleToSystem(false)
          }
          if (report) this.diagnostic('lecteur déverrouillé', { deck: label })
        })
        .catch((error: unknown) => {
          // AbortError : un vrai morceau l'a pris aussitôt (normal, verrou levé) ; sinon, refus.
          if (!isNotAllowed(error)) deck.unlocked = true
          else if (report) this.diagnostic('déverrouillage refusé', { deck: label, error: String(error) })
        })
    }
  }

  /** Lecture par extraits PCM via Web Audio (D-055), sans élément <audio>. */
  bufferPlayback = false

  /**
   * Pour les appareils dont l'élément <audio> ne charge rien (certaines télés) : à appeler avant
   * le premier son. Pas de time-stretch dans ce mode (la vitesse changerait la hauteur).
   */
  useBufferPlayback() {
    if (this.bufferPlayback) return
    if (this.decks) throw new Error('mode de lecture à choisir avant le premier son')
    this.bufferPlayback = true
    this.stretch = { engine: 'other', latency: () => 0, continuousRate: false }
  }

  /** État brut des lecteurs, pour diagnostiquer un appareil à distance (télé). */
  diagnostics(): Record<string, unknown> {
    return {
      context: this.context?.state ?? 'absent',
      active: this.activeIndex,
      decks: (this.decks ?? []).map((deck) => {
        const element = deck.element
        return {
          track: deck.track?.id ?? null,
          src: element.src.slice(-40),
          paused: element.paused,
          time: Math.round(element.currentTime * 10) / 10,
          ready: element.readyState,
          network: element.networkState,
          error: element.error?.code ?? null,
        }
      }),
    }
  }

  ensureContext(): AudioContext {
    if (this.context) {
      const state = this.context.state as string
      if (state === 'running') {
        this.contextStuck = false
        this.unlockDecks(false)
        return this.context
      }
      // Toujours interrompu après un appel, ou relance déjà refusée : iOS ne le rendra pas. On
      // repart d'un contexte neuf, créé dans ce geste (sinon : lecture sans son jusqu'à fermer
      // l'app). Le contrôleur relance alors le morceau à sa position.
      if (state !== 'interrupted' && !this.contextStuck) {
        void this.context.resume()
        this.unlockDecks(false)
        return this.context
      }
      this.rebuild()
    }
    const audioSession = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
    if (audioSession) {
      try {
        // Safari : la musique continue même bouton silencieux activé, comme une vraie app.
        audioSession.type = 'playback'
      } catch {
        // non supporté
      }
    }
    const context = new AudioContext({ latencyHint: 'playback' })
    const master = context.createGain()
    // Limiteur doux : filet de sécurité contre l'écrêtage pendant les superpositions.
    const limiter = context.createDynamicsCompressor()
    limiter.threshold.value = -1.5
    limiter.knee.value = 0
    limiter.ratio.value = 20
    limiter.attack.value = 0.003
    limiter.release.value = 0.15
    const bands = EQ_BANDS.map((band, i) => {
      const filter = context.createBiquadFilter()
      filter.type = band.type
      filter.frequency.value = band.frequency
      if (band.type === 'peaking') filter.Q.value = EQ_PEAKING_Q
      filter.gain.value = this.eqGains[i] ?? 0
      return filter
    })
    const preamp = context.createGain()
    preamp.gain.value = 10 ** ((preampDb(this.eqGains) + this.boostDb) / 20)
    let chain: AudioNode = master
    for (const band of bands) chain = chain.connect(band)
    chain.connect(preamp).connect(limiter)
    if (import.meta.env.VITE_MUTE_AUDIO === '1') {
      // Tests e2e : tout le graphe tourne (positions, transitions), mais rien n'atteint les
      // haut-parleurs. Jamais défini en prod.
      const mute = context.createGain()
      mute.gain.value = 0
      limiter.connect(mute).connect(context.destination)
    } else {
      limiter.connect(context.destination)
    }
    context.addEventListener('statechange', () => {
      if (this.context === context) this.onContextState()
    })
    window.clearInterval(this.watchdog)
    this.watchdog = window.setInterval(() => {
      this.checkHealth()
    }, WATCHDOG_MS)
    this.context = context
    this.master = master
    this.output = limiter
    this.eqNodes = bands
    this.eqPreamp = preamp
    this.decks = [
      new Deck(context, master, 'A', this.bufferPlayback),
      new Deck(context, master, 'B', this.bufferPlayback),
    ]
    for (const deck of this.decks) {
      deck.normalize = this.normalize
      this.watch(deck)
    }
    this.applyVolume()
    // Contexte créé dans un geste : on y fait jouer un silence aux DEUX decks. iOS ne rattache
    // l'écran verrouillé (titre, lecture/pause, voiture) qu'à un élément déjà lancé par un geste ;
    // sans ça, un morceau sur deux (celui du deck jamais touché) s'y affichait « en pause ».
    if (!this.bufferPlayback) this.unlockDecks(true)
    return context
  }

  get ready(): boolean {
    return this.context !== null
  }

  private get active(): Deck | null {
    return this.decks ? this.decks[this.activeIndex] : null
  }

  private get inactive(): Deck | null {
    return this.decks ? this.decks[this.activeIndex === 0 ? 1 : 0] : null
  }

  get current(): Track | null {
    return this.active?.track ?? null
  }

  get position(): number {
    return this.active?.position ?? 0
  }

  /** Transition d'automix en cours (deux morceaux mélangés) : ne pas y toucher. */
  get mixing(): boolean {
    return this.running !== null
  }

  get playing(): boolean {
    return this.active?.playing ?? false
  }

  get audioContext(): AudioContext | null {
    return this.context
  }

  /** Bus master (mode debug, capture du banc d'essai). */
  get masterNode(): GainNode | null {
    return this.master
  }

  /** Banc d'essai : sortie finale (après limiteur) et decks isolés (avant leur gain). */
  benchTaps(): {
    output: AudioNode
    decks: [AudioNode, AudioNode]
    elements: [Deck['element'], Deck['element']]
  } | null {
    if (!this.output || !this.decks) return null
    return {
      output: this.output,
      // Avant l'EQ et les filtres de transition : le moment d'une frappe ne change pas, mais elle
      // reste nette (un passe-bas à 350 Hz la rendait molle et faussait la re-détection).
      decks: [this.decks[0].normalization, this.decks[1].normalization],
      elements: [this.decks[0].element, this.decks[1].element],
    }
  }

  debug(): EngineDebug {
    const running = this.running
    const a = running?.a ?? this.active
    const b = running?.b ?? this.inactive
    return {
      plan: this.nextPlan,
      active: running?.plan ?? null,
      transitionStart: running?.t0 ?? null,
      contextTime: this.context?.currentTime ?? 0,
      aTrack: a?.track ?? null,
      bTrack: b?.track ?? null,
      aPosition: a?.position ?? 0,
      bPosition: b?.position ?? 0,
      phaseErrorMs: this.phaseErrors.length ? Math.round(median(this.phaseErrors) * 10000) / 10 : null,
      bRate: b?.element.playbackRate ?? 1,
      aRate: a?.element.playbackRate ?? 1,
      lateMs: this.lastLateMs,
      aDeckIndex: a && this.decks ? this.decks.indexOf(a) : -1,
      bDeckIndex: b && this.decks ? this.decks.indexOf(b) : -1,
      stretch: this.stretch.engine,
    }
  }

  setSettings(settings: TransitionSettings) {
    this.settings = settings
    this.arm()
  }

  /** Même volume pour tous les sons (D-067) : coupé, chaque morceau garde le niveau de son master. */
  private normalize = true

  setNormalize(on: boolean) {
    this.normalize = on
    for (const deck of this.decks ?? []) {
      deck.normalize = on
      deck.setNormalization(deck.track?.gain_db ?? 0)
    }
  }

  setVolume(volume: number, muted: boolean) {
    this.volume = Math.max(0, Math.min(1, volume))
    this.muted = muted
    this.applyVolume()
  }

  /** Égaliseur de l'appareil : appliqué en douceur (pas de clic), même pendant un mix. */
  setEqualizer(gains: EqGains) {
    this.eqGains = [...gains]
    const context = this.context
    if (!context || !this.eqPreamp) return
    const now = context.currentTime
    this.eqNodes.forEach((node, i) => {
      node.gain.setTargetAtTime(this.eqGains[i] ?? 0, now, 0.05)
    })
    this.eqPreamp.gain.setTargetAtTime(10 ** ((preampDb(this.eqGains) + this.boostDb) / 20), now, 0.05)
  }

  /** Booster de volume : quelques dB de plus, le limiteur empêche la saturation. */
  setBoost(db: number) {
    this.boostDb = Math.max(0, db)
    this.setEqualizer(this.eqGains)
  }

  /** Nœuds de l'égaliseur (tests e2e : vérifier que le réglage atteint vraiment le son). */
  get equalizerState(): { gains: number[]; preamp: number } | null {
    if (!this.eqPreamp) return null
    return { gains: this.eqNodes.map((n) => n.gain.value), preamp: this.eqPreamp.gain.value }
  }

  private applyVolume() {
    if (!this.master || !this.context) return
    // Courbe perceptive (le curseur linéaire sonne plus naturel au carré).
    const target = this.muted ? 0 : this.volume ** 2
    this.master.gain.setTargetAtTime(target, this.context.currentTime, 0.02)
  }

  /** Lance un morceau (clic, saut, reprise). Interrompt proprement toute transition en cours. */
  async playTrack(track: Track, position?: number, autoplay = true): Promise<void> {
    this.ensureContext()
    const generation = ++this.generation
    this.intent++
    this.launching = generation
    this.wantPlaying = autoplay
    this.interrupted = null
    this.cancelRecovery()
    this.disarm()
    this.finishTransition()
    // Morceau lancé à la main : il part à sa vitesse d'origine, aucun retour au tempo en cours.
    window.clearInterval(this.tempoReturn)
    this.unlockDecks(false, true)
    const outgoing = this.active
    const incoming = this.inactive
    if (!incoming || !this.context) return
    if (outgoing?.track) {
      // Même mécanisme qu'une transition : le deck sortant s'éteint puis se libère, et le
      // préchargement du suivant attend qu'il soit libre (sinon on effacerait le préchargé).
      const context = this.context
      outgoing.rampGain(0, SKIP_FADE_S)
      this.fading = {
        deck: outgoing,
        until: context.currentTime + SKIP_FADE_S,
        cleanup: scheduleAt(context, context.currentTime + SKIP_FADE_S + 0.04, () => {
          this.finishTransition()
        }),
      }
    }
    this.activeIndex = this.activeIndex === 0 ? 1 : 0
    this.prepared = null
    try {
      await incoming.load(track, position ?? usefulStart(track))
      if (generation !== this.generation) return
      incoming.setGain(0)
      if (autoplay) {
        await incoming.play()
        if (generation !== this.generation) return
        incoming.rampGain(1, START_FADE_S)
      } else {
        incoming.setGain(1)
        incoming.setVisibleToSystem(true)
      }
      this.events.onPlayingChange(autoplay)
      this.prepareNext()
      this.arm()
    } catch (error) {
      if (generation !== this.generation) return
      if (isNotAllowed(error)) {
        // Morceau chargé et prêt : il attend un toucher, sans passer au suivant.
        this.blocked(incoming, 'lancement')
        this.prepareNext()
        return
      }
      // Rien ne joue : ne pas rester affiché « en lecture » (le contrôleur peut passer au suivant).
      this.wantPlaying = false
      this.events.onPlayingChange(false)
      this.events.onError(
        track,
        error instanceof Error ? error.message : t('Lecture impossible', 'Playback failed'),
      )
    } finally {
      if (this.launching === generation) this.launching = null
    }
  }

  /** Lecture refusée faute de geste : pause franche, morceau gardé, l'utilisateur relance. */
  private blocked(deck: Deck, where: string) {
    this.wantPlaying = false
    this.interrupted = null
    this.disarm()
    this.diagnostic('lecture refusée sans geste', {
      where,
      deck: deck.element.dataset.deck ?? '?',
      unlocked: this.decks?.map((d) => d.unlocked) ?? [],
    })
    this.events.onPlayingChange(false)
    if (deck.track) this.events.onBlocked?.(deck.track)
  }

  async resume(): Promise<void> {
    // Avant de lire le deck : un contexte bloqué est reconstruit ici (decks neufs, sans morceau).
    this.ensureContext()
    const deck = this.active
    if (!deck?.track) return
    const intent = ++this.intent
    this.wantPlaying = true
    this.interrupted = null
    // play() AVANT toute attente : iOS ne l'accepte que pendant le geste (attendre d'abord la
    // relance du contexte audio le faisait refuser). Le contexte, lui, a été relancé plus haut.
    const started = deck.play()
    // Affiché tout de suite : un second appui rapide doit mettre en pause, pas relancer.
    this.events.onPlayingChange(true)
    try {
      await Promise.all([started, this.wakeContext()])
    } catch (error) {
      // Pause (ou autre morceau) pendant l'attente : play() est abandonné, c'est normal.
      if (intent !== this.intent) return
      if (!isNotAllowed(error)) throw error
      this.blocked(deck, 'reprise')
      return
    }
    // Sans ce contrôle, une reprise dépassée remettait l'app « en lecture » après la pause.
    if (intent !== this.intent) return
    deck.claimSystemControls()
    deck.rampGain(1, START_FADE_S)
    this.events.onPlayingChange(true)
    this.arm()
  }

  /**
   * Relance le contexte audio s'il est arrêté. Déjà en marche, surtout ne pas y toucher : iOS le
   * ferait passer devant le morceau et lui enverrait les boutons de l'écran verrouillé (D-071).
   */
  private async wakeContext() {
    if (this.context?.state === 'running') return
    await this.context?.resume().catch(() => undefined)
  }

  pause() {
    this.intent++
    this.wantPlaying = false
    this.interrupted = null
    this.cancelRecovery()
    this.disarm()
    this.finishTransition()
    this.active?.pause()
    this.events.onPlayingChange(false)
  }

  /**
   * Seek sans « traîne » : pendant qu'il va chercher la nouvelle position, le navigateur continue
   * de jouer son tampon (0,5 à 1 s sur Safari iOS). On coupe le deck en 20 ms, on attend `seeked`,
   * puis on remonte en 30 ms : on n'entend jamais l'ancienne position.
   */
  seek(seconds: number) {
    const deck = this.active
    if (!deck?.track) return
    this.disarm()
    this.finishTransition()
    const generation = ++this.seekGeneration
    const target = Math.max(0, Math.min(seconds, deck.track.duration_s - 0.05))
    const wasPlaying = deck.playing
    if (wasPlaying) deck.rampGain(0, SEEK_MUTE_S)
    const element = deck.element
    let restored = false
    const restore = () => {
      if (restored) return
      restored = true
      element.removeEventListener('seeked', restore)
      window.clearTimeout(fallback)
      // Un seek plus récent a pris le relais : c'est lui qui rétablira le son.
      if (generation !== this.seekGeneration || deck !== this.active) return
      if (wasPlaying) deck.rampGain(1, START_FADE_S)
      this.arm()
    }
    // Filet de sécurité si `seeked` n'arrivait jamais (réseau coupé) : on ne reste pas muet.
    const fallback = window.setTimeout(restore, SEEK_TIMEOUT_MS)
    element.addEventListener('seeked', restore)
    window.setTimeout(
      () => {
        if (generation === this.seekGeneration) element.currentTime = target
      },
      wasPlaying ? SEEK_MUTE_S * 1000 : 0,
    )
  }

  /** Morceau à enchaîner automatiquement, et son plan (null : plan local gapless/crossfade). */
  setNext(track: Track | null, plan: MixPlan | null = null) {
    const changed = track?.id !== this.nextTrack?.id
    this.nextTrack = track
    this.nextPlan = plan
    if (changed) {
      this.prepared = null
      this.prepareNext()
    } else {
      // Le plan est arrivé après le préchargement : on place B à son point d'entrée.
      this.positionPrepared(this.entryPosition())
      // Analyse arrivée après le préchargement : niveau normalisé (B est encore muet).
      const deck = this.inactive
      if (track && deck?.track?.id === track.id && !deck.playing) deck.setNormalization(track.gain_db ?? 0)
    }
    this.arm()
  }

  /**
   * Où précharger B : à son point d'entrée prévu (moins la pré-lecture muette du beatmatch).
   * Sinon, au moment du mix, l'élément doit sauter dans le fichier (1 à 2 s sur iPhone en
   * Wi-Fi quand l'entrée est à 16 s) et B démarre en retard.
   */
  private entryPosition(): number {
    const next = this.nextTrack
    if (!next) return 0
    const plan = this.settings.mode === 'automix' ? this.nextPlan : null
    if (!plan) return usefulStart(next)
    const preroll = plan.beatmatch ? PREROLL_S * plan.tempo_ratio * this.activeRate() : 0
    return Math.max(usefulStart(next), plan.b_start - preroll)
  }

  /** Repositionne le deck préchargé (à l'arrêt) : le navigateur bufferise d'avance. */
  private positionPrepared(position: number) {
    const deck = this.inactive
    const next = this.nextTrack
    const prepared = this.prepared
    if (!deck || !next || !prepared) return
    const token = this.transitionToken
    void prepared.then(() => {
      // Une transition a démarré entre-temps : elle a placé B elle-même, on n'y touche plus
      // (constaté au banc : ce rappel replaçait B 1,7 s trop loin pendant son démarrage).
      if (token !== this.transitionToken) return
      if (this.nextTrack?.id !== next.id || deck.playing || this.running) return
      if (Math.abs(deck.position - position) > 0.05) deck.element.currentTime = position
    })
  }

  stop() {
    this.generation++
    this.intent++
    this.wantPlaying = false
    this.interrupted = null
    this.cancelRecovery()
    this.disarm()
    this.finishTransition()
    for (const deck of this.decks ?? []) deck.unload()
    this.events.onPlayingChange(false)
  }

  /** Libère tout (decks, contexte audio) : le moteur ne doit plus jamais sonner. */
  dispose() {
    this.stop()
    window.clearInterval(this.watchdog)
    void this.context?.close()
    this.context = null
    this.decks = null
    this.master = null
    this.output = null
    this.eqNodes = []
    this.eqPreamp = null
  }

  // --- Interne ----------------------------------------------------------------------------

  private planFor(a: Track, b: Track): MixPlan {
    // Le plan serveur ne s'applique qu'en mode automix ; sinon plan local gapless/crossfade.
    if (this.settings.mode === 'automix' && this.nextPlan) return this.chainable(this.nextPlan)
    return localPlan(a, b, this.settings)
  }

  /** Vitesse de lecture actuelle de A (1, sauf sur Safari après un mix : vitesse gardée). */
  private activeRate(): number {
    return this.active?.element.playbackRate || 1
  }

  /**
   * Vitesse de B au début du mix : celle des grilles au point de sortie, multipliée par la vitesse
   * actuelle de A (Safari : A peut encore jouer à la vitesse du mix précédent).
   */
  private incomingRate(plan: MixPlan, aRate: number): number {
    return plan.beatmatch ? aRate * gridRate(plan, plan.a_start) : 1
  }

  /**
   * Plan exécutable avec A à sa vitesse actuelle. Étirement cumulé trop fort (Safari, mixes
   * successifs dans le même sens) : fondu simple au même endroit plutôt qu'un B dénaturé.
   */
  private chainable(plan: MixPlan): MixPlan {
    const aRate = this.activeRate()
    if (!plan.beatmatch || Math.abs(this.incomingRate(plan, aRate) - 1) <= MAX_CHAINED_STRETCH) return plan
    const fade = Math.min(plan.duration, this.settings.crossfadeSeconds)
    return planAfterSeek(plan, plan.a_start, plan.a_start + fade, fade, plan.b_start)
  }

  private prepareNext() {
    const deck = this.inactive
    const next = this.nextTrack
    // Le deck inactif est occupé par la fin d'une transition : on préparera après.
    if (!deck || !next || this.fading || this.prepared) return
    if (deck.track?.id === next.id && deck.element.src.endsWith(next.audio_url)) {
      this.prepared = Promise.resolve()
      return
    }
    deck.setGain(0)
    deck.setVisibleToSystem(false)
    this.prepared = deck.load(next, this.entryPosition()).catch((error: unknown) => {
      this.prepared = null
      this.events.onError(
        next,
        error instanceof Error ? error.message : t('Préchargement impossible', 'Preload failed'),
      )
    })
  }

  private disarm() {
    this.armed?.cancel()
    this.armed = null
  }

  private arm() {
    this.disarm()
    const deck = this.active
    const next = this.nextTrack
    const context = this.context
    if (!deck?.track || !next || !context || !deck.playing || this.running) return
    const plan = this.planFor(deck.track, next)
    // A joué à la vitesse ρ (Safari après un mix) : il atteint a_start en (a_start − pos) / ρ.
    const aRate = deck.element.playbackRate || 1
    const remaining = (plan.a_start - deck.position) / aRate
    const generation = this.generation
    if (remaining <= 0.05) {
      // Curseur placé après le point de mix : le morceau continue d'où on l'a mis, puis
      // s'enchaîne par un fondu court juste avant sa fin (avant : saut immédiat au suivant).
      // Fondu simple : B part de son début (le point d'entrée du plan n'a de sens qu'avec le mix
      // prévu), préchargé dès maintenant pour démarrer sans délai.
      const late = planAfterSeek(
        plan,
        deck.position,
        usefulEnd(deck.track),
        this.settings.crossfadeSeconds,
        usefulStart(next),
      )
      this.positionPrepared(late.b_start)
      const wait = Math.max(0, late.a_start - deck.position) / aRate
      if (wait <= 0.05) {
        void this.transition(late, context.currentTime, 0, generation)
        return
      }
      this.armed = scheduleAt(context, context.currentTime + wait, (lateBy) => {
        this.armed = null
        void this.transition(late, context.currentTime, lateBy, generation)
      })
      return
    }
    const t0 = context.currentTime + remaining
    // Beatmatch : B démarre avant T0, muet, pour que la correction de phase converge.
    const preroll = plan.beatmatch
      ? Math.min(PREROLL_S, plan.b_start / this.incomingRate(plan, aRate), remaining)
      : 0
    this.armed = scheduleAt(context, t0 - preroll, (lateBy) => {
      this.armed = null
      void this.transition(plan, t0, lateBy, generation)
    })
  }

  private async transition(plan: MixPlan, t0: number, lateBy: number, generation: number): Promise<void> {
    const from = this.active
    const to = this.inactive
    const next = this.nextTrack
    const context = this.context
    if (!from || !to || !next || !context || generation !== this.generation) return
    if (this.transitionPending) return
    this.transitionPending = true
    try {
      await this.runTransition(plan, t0, lateBy, generation, from, to, next, context)
    } finally {
      this.transitionPending = false
    }
  }

  private async runTransition(
    plan: MixPlan,
    t0: number,
    lateBy: number,
    generation: number,
    from: Deck,
    to: Deck,
    next: Track,
    context: AudioContext,
  ): Promise<void> {
    this.transitionToken++
    const interruptions = this.interruptions
    // Pause, seek ou saut pendant une attente : l'enchaînement est abandonné. Sinon B démarrait
    // après une pause : musique en route, app et écran verrouillé affichant « en pause ».
    const abandoned = () => {
      if (generation === this.generation && interruptions === this.interruptions) return false
      // `playTrack` a pu reprendre ce deck pour un autre morceau : ne pas le couper.
      if (to !== this.active) {
        to.pause()
        to.setVisibleToSystem(false)
      }
      return true
    }
    const aRate = from.element.playbackRate || 1
    const scale = 1 / aRate
    const bRate = this.incomingRate(plan, aRate)
    // Le son étiré ne sort pas quand currentTime l'annonce (D-047) : B vise sa position décalée
    // de la différence de latence entre sa vitesse et celle de A.
    const shift = plan.beatmatch ? bRate * (this.stretch.latency(bRate) - this.stretch.latency(aRate)) : 0
    try {
      if (!this.prepared) this.prepareNext()
      await this.prepared
      if (abandoned()) return
      // Position de B pour être à `b_start` pile à T0, à sa vitesse de mix.
      const lead = Math.max(0, t0 - context.currentTime)
      const wanted = plan.b_start + shift - lead * bRate
      // b_start négatif (echo out) : le premier temps de B arrive moins d'une mesure après son
      // début ; B démarre donc APRÈS T0, quand sa position 0 doit sonner.
      const delay = !plan.beatmatch && wanted < 0 ? -wanted / bRate : 0
      const startAt = Math.max(0, wanted)
      if (Math.abs(to.position - startAt) > 0.03) to.element.currentTime = startAt
      // Vitesse fixée AVANT play() : sur Safari, la changer pendant la lecture coupe le son.
      to.setRate(bRate)
      to.setGain(0)
      if (plan.type === 'echo_out' && plan.bar_seconds) from.setEchoTime((plan.bar_seconds / 4) * scale)
      if (delay > 0.02) {
        scheduleAt(context, context.currentTime + delay, () => {
          // Saut ou pause entre-temps : B ne doit pas partir seul. Après un simple seek, B est
          // resté le morceau en cours : il doit partir, sinon plus rien ne joue.
          if (generation !== this.generation || to !== this.active) return
          if (!this.wantPlaying || !to.element.paused) return
          to.play().catch((error: unknown) => {
            if (isNotAllowed(error)) {
              this.finishTransition()
              this.blocked(to, 'enchaînement différé')
              return
            }
            this.events.onError(
              next,
              error instanceof Error ? error.message : t('Enchaînement impossible', 'Transition failed'),
            )
          })
        })
      } else {
        await to.play()
        if (abandoned()) return
        // Garde-fou : B doit être là où le plan l'attend (à la vitesse de mix près). Un écart de
        // plus d'un demi-temps ne se rattrape pas par la correction de phase (±3 %).
        const expected = plan.b_start + shift - Math.max(0, t0 - context.currentTime) * bRate
        if (Math.abs(to.position - expected) > 0.25) to.element.currentTime = Math.max(0, expected)
      }
    } catch (error) {
      if (abandoned()) return
      if (isNotAllowed(error)) {
        this.transitionRefused(from, to, next)
        return
      }
      to.setVisibleToSystem(false)
      this.events.onError(
        next,
        error instanceof Error ? error.message : t('Enchaînement impossible', 'Transition failed'),
      )
      // A est déjà fini : sans relais, l'app restait « en lecture » à -0:00, sans aucun son.
      if (!from.playing && this.wantPlaying) this.chainFailed()
      return
    }
    const start = Math.max(t0, context.currentTime)
    for (const automation of plan.automation_a) {
      const param = from.param(automation.param)
      if (param) scheduleAutomation(param, automation, start, scale)
    }
    for (const automation of plan.automation_b) {
      const param = to.param(automation.param)
      if (param) scheduleAutomation(param, automation, start, scale)
    }
    this.activeIndex = this.activeIndex === 0 ? 1 : 0
    this.nextTrack = null
    this.nextPlan = null
    this.prepared = null
    this.running = { plan, t0: start, a: from, b: to, scale }
    this.lastLateMs = Math.round(lateBy * 1000)
    this.phaseErrors = [] // sinon le debug affiche l'écart du mix précédent
    if (plan.beatmatch) this.startPhaseLock(plan, from, to, aRate)
    this.fading = {
      deck: from,
      until: start + plan.duration * scale,
      cleanup: scheduleAt(context, start + plan.duration * scale + 0.05, () => {
        this.endTransition()
      }),
    }
    this.events.onTransitionFired?.(lateBy, plan)
    this.events.onAdvance(next)
  }

  /**
   * iOS refuse de lancer B (deck jamais autorisé). Tant que A joue, on le laisse finir : sa fin
   * retentera l'enchaînement. A fini : B devient le morceau en cours, en pause, prêt à être
   * relancé d'un toucher (avant : erreur, puis saut au suivant, refusé lui aussi).
   */
  private transitionRefused(from: Deck, to: Deck, next: Track) {
    to.setGain(0)
    if (from.playing) {
      to.setVisibleToSystem(false)
      this.diagnostic('enchaînement refusé sans geste : le morceau continue', {
        deck: to.element.dataset.deck ?? '?',
      })
      return
    }
    this.transitionToken++
    this.activeIndex = this.activeIndex === 0 ? 1 : 0
    this.nextTrack = null
    this.nextPlan = null
    this.prepared = null
    from.unload()
    to.resetEffects()
    to.setRate(1)
    this.events.onAdvance(next)
    this.blocked(to, 'enchaînement')
  }

  /** Plus rien ne joue et rien ne suivra : l'état le dit, le contrôleur tente la suite. */
  private chainFailed() {
    this.wantPlaying = false
    this.disarm()
    this.diagnostic('enchaînement impossible')
    this.events.onPlayingChange(false)
    this.events.onChainFailed?.()
  }

  /**
   * Correction de phase continue : la position attendue de B se déduit de celle de A sur les
   * grilles (même horloge), décalée de la latence du time-stretch ; la vitesse de base suit la
   * pente des grilles, l'écart (filtré par une médiane) est rattrapé par de petits ajustements.
   * Chromium : la vitesse reste d'un seul côté de 1 (la latence y saute de 19 ms). Safari : la
   * vitesse n'est jamais modifiée pendant la lecture (coupure du son) ; l'écart est seulement
   * mesuré (mode debug, banc d'essai).
   */
  private startPhaseLock(plan: MixPlan, a: Deck, b: Deck, aRate: number) {
    this.stopPhaseLock()
    this.phaseErrors = []
    let side: RateSide | null = null
    let ticks = 0
    const stretch = this.stretch
    this.phaseLoop = window.setInterval(() => {
      if (!a.playing || !b.playing) return
      const aPosition = a.position
      const bRate = b.element.playbackRate
      const shift = bRate * (stretch.latency(bRate) - stretch.latency(aRate))
      this.phaseErrors.push(b.position - (expectedBPosition(plan, aPosition) + shift))
      if (this.phaseErrors.length > PHASE_WINDOW) this.phaseErrors.shift()
      ticks += 1
      if (this.phaseErrors.length < 3) return
      const error = median(this.phaseErrors)
      if (!stretch.continuousRate) {
        // Attendre que B tourne vraiment (WebKit : currentTime immobile au démarrage de play()).
        if (ticks < 12) return
        // Safari : vitesse intouchable, l'écart de départ (latence de play(), 0,1 à 0,4 s mesurés)
        // ne se rattrape pas. Mieux vaut un echo out net qu'un chevauchement « en galop ».
        if (Math.abs(error) > FIXED_RATE_MAX_PHASE_ERROR_S) {
          this.stopPhaseLock()
          this.fallBackToEchoOut(plan, a, b)
        }
        return
      }
      const base = aRate * gridRate(plan, aPosition)
      const rate = phaseCorrectedRate(base, error)
      if (stretch.engine === 'blink') {
        side ??= chooseSide(base, error)
        b.setRate(clampToSide(rate, side))
      } else {
        b.setRate(rate)
      }
    }, PHASE_TICK_MS)
  }

  /**
   * Mix beatmatché impossible à caler (Safari) : A part en écho sur sa prochaine mesure (au moins
   * un temps plus tard), B passe alors seul à plein volume, effets au neutre.
   */
  private fallBackToEchoOut(plan: MixPlan, a: Deck, b: Deck) {
    const context = this.context
    const running = this.running
    if (!context || running?.a !== a || running.b !== b || !plan.bar_seconds) return
    const now = context.currentTime
    const bar = plan.bar_seconds * running.scale
    const beat = bar / 4
    const cut = nextBarAfter(running.t0, bar, now, beat)
    const end = running.t0 + plan.duration * running.scale
    if (cut >= end - beat) return // la fin du mix est déjà là : on le laisse finir
    a.setEchoTime(beat)
    for (const deck of [a, b]) {
      for (const name of ['gain', 'echo', 'low', 'mid', 'high', 'highpass', 'lowpass']) {
        const param = deck.param(name)
        if (!param) continue
        param.cancelScheduledValues(now)
        param.setValueAtTime(param.value, now)
      }
    }
    const echo = a.param('echo')
    echo?.linearRampToValueAtTime(0.55, cut)
    echo?.linearRampToValueAtTime(0, cut + bar)
    a.gain.gain.setValueAtTime(a.gain.gain.value, cut - 0.05)
    a.gain.gain.linearRampToValueAtTime(0, cut)
    b.gain.gain.setValueAtTime(b.gain.gain.value, cut - beat / 2)
    b.gain.gain.linearRampToValueAtTime(1, cut)
    b.resetEffects(cut)
    const fading = this.fading
    if (fading?.deck === a) {
      fading.cleanup.cancel()
      this.fading = {
        deck: a,
        until: cut + bar,
        cleanup: scheduleAt(context, cut + bar + 0.05, () => {
          this.endTransition()
        }),
      }
    }
  }

  private stopPhaseLock() {
    window.clearInterval(this.phaseLoop)
    this.phaseLoop = undefined
  }

  /** Après un beatmatch, B revient progressivement à son tempo d'origine. */
  private returnToTempo(deck: Deck, plan: MixPlan) {
    window.clearInterval(this.tempoReturn)
    const from = deck.element.playbackRate
    if (!plan.tempo_return_bars || Math.abs(from - 1) < 0.001) {
      deck.setRate(1)
      return
    }
    const steps = Math.max(1, Math.round((plan.tempo_return_bars * plan.bar_seconds * 1000) / 200))
    let step = 0
    this.tempoReturn = window.setInterval(() => {
      // Le deck n'est plus celui qu'on écoute (saut, morceau suivant) : surtout ne plus toucher à
      // sa vitesse. Avant, un dernier pas partait quand même, parfois pendant le chargement du
      // morceau suivant sur ce deck ; au banc, Chromium ignorait ensuite les vitesses de la
      // correction de phase de ce morceau (B bloqué 30-40 ms en retard, 2 transitions sur 14).
      if (deck !== this.active) {
        window.clearInterval(this.tempoReturn)
        return
      }
      step += 1
      deck.setRate(from + (1 - from) * (step / steps))
      if (step >= steps) {
        window.clearInterval(this.tempoReturn)
        deck.setRate(1)
      }
    }, 200)
  }

  /**
   * Fin naturelle d'une transition : on arme celle d'après. Pendant le mix, `arm()` ne fait rien
   * (le plan suivant, arrivé entre-temps, ne pouvait pas être armé) : sans ceci, le morceau
   * suivant jouait jusqu'au bout puis tout s'arrêtait (une file de 3 morceaux s'arrêtait après
   * le 2e, sauf si la file changeait entre-temps, comme avec la radio).
   */
  private endTransition() {
    this.finishTransition()
    this.arm()
    // Le morceau sortant vient d'être libéré : on redonne à iOS l'état réel (en lecture), sinon
    // l'écran verrouillé peut rester sur le deck qui s'est arrêté.
    if (this.active?.playing) {
      this.active.claimSystemControls()
      this.events.onPlayingChange(true)
    }
  }

  /** Termine immédiatement la transition en cours (le morceau sortant s'arrête). */
  private finishTransition() {
    this.interruptions++
    this.stopPhaseLock()
    const running = this.running
    this.running = null
    const fading = this.fading
    if (fading) {
      this.fading = null
      fading.cleanup.cancel()
      fading.deck.unload()
    }
    const active = this.active
    if (active?.track && this.context) {
      active.resetEffects()
      // Transition interrompue (pause, seek) : le morceau entrant passe au volume plein.
      if (active.playing && active.gain.gain.value < 0.999) active.rampGain(1, START_FADE_S)
      // Safari : changer la vitesse coupe le son ; B garde celle du mix jusqu'à sa fin (D-047).
      if (running?.plan.beatmatch && this.stretch.continuousRate) this.returnToTempo(active, running.plan)
    }
    this.prepareNext()
  }

  // --- Ce que le système fait à la lecture (iOS en arrière-plan, voiture, réseau mobile) -------

  private diagnostic(message: string, context: Record<string, unknown> = {}) {
    this.events.onDiagnostic?.(message, {
      ...context,
      context: this.context?.state ?? 'absent',
      hidden: document.visibilityState === 'hidden',
      track: this.active?.track?.id ?? null,
      position: Math.round((this.active?.position ?? 0) * 10) / 10,
    })
  }

  /**
   * iOS interrompt le contexte audio (appel, Siri, guidage GPS, sortie Bluetooth qui change) et ne
   * le relance pas toujours. Tous les sons passent par lui : sans relance, l'app « joue » en
   * silence, et l'écran verrouillé ou la voiture croient qu'elle joue (leur bouton envoie
   * « pause »). On tente la relance ; si iOS la refuse, on passe en vraie pause : le bouton
   * lecture de la voiture relancera tout.
   */
  private onContextState() {
    const context = this.context
    if (!context) return
    this.diagnostic('contexte audio')
    if (context.state === 'running') {
      this.contextStuck = false
      // Le contexte vient de (re)démarrer : iOS l'a placé devant le morceau.
      this.active?.claimSystemControls()
      this.resumeAfterInterruption()
      return
    }
    if (context.state === 'closed' || !this.wantPlaying) return
    this.reviveContext()
  }

  /**
   * Fin d'appel ou d'alarme : iOS rend le contexte audio, la musique repart d'elle-même. Pas
   * après un casque ou une voiture débranchés (le contexte n'a pas été interrompu) : là, la pause
   * reste, comme dans toute app de musique.
   */
  private resumeAfterInterruption() {
    const interrupted = this.interrupted
    const deck = this.active
    if (!interrupted || this.wantPlaying || !deck?.track) return
    this.interrupted = null
    if (Date.now() - interrupted.since > INTERRUPTION_RESUME_MS) return
    this.diagnostic('fin d’interruption : reprise')
    this.resume().catch((error: unknown) => {
      this.diagnostic('reprise refusée', { error: error instanceof Error ? error.message : String(error) })
      this.wantPlaying = false
      this.events.onPlayingChange(false)
    })
  }

  /**
   * Contexte audio à remplacer : decks et contexte libérés, puis recréés par `ensureContext`.
   * Un élément <audio> ne se branche qu'une fois sur un contexte : les decks sont neufs aussi.
   */
  private rebuild() {
    this.diagnostic('contexte audio bloqué : reconstruction')
    this.generation++
    this.intent++
    this.wantPlaying = false
    this.interrupted = null
    this.contextStuck = false
    this.cancelRecovery()
    this.disarm()
    this.finishTransition()
    window.clearInterval(this.tempoReturn)
    for (const deck of this.decks ?? []) deck.unload()
    this.prepared = null
    window.clearInterval(this.watchdog)
    const old = this.context
    this.context = null
    this.decks = null
    this.master = null
    this.output = null
    this.eqNodes = []
    this.eqPreamp = null
    void old?.close().catch(() => undefined)
    this.events.onPlayingChange(false)
  }

  private reviveContext() {
    const context = this.context
    if (!context) return
    void context.resume().catch(() => undefined)
    window.setTimeout(() => {
      if (this.context !== context || !this.wantPlaying) return
      if ((context.state as string) === 'running') return
      this.contextStuck = true
      this.systemPause(`contexte audio ${context.state}`)
    }, RESUME_GRACE_MS)
  }

  /**
   * La lecture s'est arrêtée sans l'utilisateur : l'app le reflète (lecteur, écran verrouillé).
   * `resumable` : interruption (appel, alarme) dont la fin relancera la musique.
   */
  private systemPause(reason: string, resumable = true) {
    if (!this.wantPlaying) return
    this.intent++
    this.wantPlaying = false
    this.interrupted = resumable ? { since: Date.now() } : null
    this.diagnostic(reason)
    this.disarm()
    this.finishTransition()
    // Déjà en pause (iOS l'a fait) : surtout ne pas rappeler pause(). Pendant une interruption,
    // WebKit retient alors « l'app a mis en pause » et ne relance plus le morceau à la fin de
    // l'appel.
    const element = this.active?.element
    if (element && !element.paused) element.pause()
    this.events.onPlayingChange(false)
  }

  /**
   * Toutes les 2 s : contexte audio arrêté sans événement, ou lecture figée faute de données
   * (réseau mobile coupé sans erreur : Safari attend indéfiniment, en silence).
   */
  private checkHealth() {
    const deck = this.active
    const context = this.context
    if (!this.wantPlaying || !deck?.track || !context || this.recovery) {
      this.stall = null
      this.silentSince = null
      return
    }
    if (context.state !== 'running') {
      this.reviveContext()
      return
    }
    const now = Date.now()
    if (deck.element.paused || this.running) {
      this.stall = null
      const expected = this.running !== null || this.transitionPending || this.launching !== null
      if (expected) this.silentSince = null
      else if (this.silentSince === null) this.silentSince = now
      else this.recoverSilence(deck)
      return
    }
    this.silentSince = null
    const position = deck.position
    if (!this.stall || Math.abs(position - this.stall.position) > 0.05) {
      this.stall = { position, since: now }
      return
    }
    if (now - this.stall.since >= STALL_LIMIT_MS) {
      this.stall = null
      this.diagnostic('lecture bloquée (réseau)')
      this.recoverNetwork(deck)
    }
  }

  /**
   * « En lecture », mais l'élément est arrêté depuis deux passages : une pause du système a été
   * manquée (deck pas encore actif au moment de l'événement), ou un enchaînement s'est perdu.
   * On relance vraiment ; à défaut, on affiche la pause.
   */
  private recoverSilence(deck: Deck) {
    this.silentSince = null
    this.diagnostic('en lecture sans son : relance', { ended: deck.element.ended })
    if (deck.element.ended) {
      this.trackFinished(deck)
      return
    }
    this.resume().catch(() => {
      this.systemPause('relance impossible', false)
    })
  }

  /** Recharge le morceau en cours à la même position, avec des délais croissants, puis pause. */
  private recoverNetwork(deck: Deck) {
    const track = deck.track
    if (!track) return
    const attempt = this.recovery?.trackId === track.id ? this.recovery.attempt : 0
    if (this.recovery?.timer !== undefined) return // une reprise est déjà programmée
    const delay = NETWORK_RETRY_MS[attempt]
    if (delay === undefined) {
      this.recovery = null
      this.systemPause('connexion perdue', false)
      this.events.onNetworkLost?.(track)
      return
    }
    const position = deck.position
    this.disarm()
    this.diagnostic('coupure réseau : reprise programmée', { attempt: attempt + 1, delay_ms: delay })
    const recovery = { trackId: track.id, attempt: attempt + 1, timer: undefined as number | undefined }
    this.recovery = recovery
    recovery.timer = window.setTimeout(() => {
      recovery.timer = undefined
      void this.reloadActive(deck, track, position)
    }, delay)
  }

  private retryNow() {
    const recovery = this.recovery
    const deck = this.active
    if (!recovery || recovery.timer === undefined || !deck?.track) return
    window.clearTimeout(recovery.timer)
    recovery.timer = undefined
    void this.reloadActive(deck, deck.track, deck.position)
  }

  private async reloadActive(deck: Deck, track: Track, position: number) {
    const generation = this.generation
    const stillWanted = () =>
      generation === this.generation &&
      deck === this.active &&
      deck.track?.id === track.id &&
      this.wantPlaying
    if (!stillWanted()) return
    try {
      deck.setGain(0)
      await deck.load(track, position, true)
      if (!stillWanted()) return
      await this.wakeContext()
      await deck.play()
      if (!stillWanted()) return
      deck.rampGain(1, START_FADE_S)
      this.diagnostic('reprise après coupure réseau')
      this.prepareNext()
      this.arm()
    } catch (error) {
      if (!stillWanted()) return
      if (isNotAllowed(error)) this.blocked(deck, 'reprise après coupure réseau')
      else this.recoverNetwork(deck)
    }
  }

  private cancelRecovery() {
    if (this.recovery?.timer !== undefined) window.clearTimeout(this.recovery.timer)
    this.recovery = null
    this.stall = null
  }

  private trackFinished(deck: Deck) {
    // Silence de déverrouillage iOS (unlock) : pas un vrai morceau, rien à enchaîner.
    if (isSilent(deck.element.src)) return
    if (deck !== this.active || this.fading) return
    const next = this.nextTrack
    // Transition déjà lancée, B encore en chargement (réseau lent) : elle enchaînera seule.
    if (this.transitionPending) return
    if (next && this.wantPlaying && this.context) {
      // La fin est arrivée avant le déclencheur (morceau sans silence final, déclencheur
      // retardé en arrière-plan, réseau lent) : on enchaîne au lieu de s'arrêter.
      if (!this.armed) this.diagnostic('fin du morceau sans transition armée')
      this.disarm()
      const plan = localPlan(deck.track ?? next, next, { ...this.settings, mode: 'gapless' })
      void this.transition(plan, this.context.currentTime, 0, this.generation)
      return
    }
    this.wantPlaying = false
    this.events.onPlayingChange(false)
    this.events.onEnded()
  }

  private watch(deck: Deck) {
    deck.element.addEventListener('ended', () => {
      this.trackFinished(deck)
    })
    deck.element.addEventListener('pause', () => {
      // Pause qui ne vient pas de l'app : iOS (appel, Siri, GPS, casque ou voiture débranché).
      // À la fin d'un morceau, `pause` précède `ended` : ce n'en est pas une.
      if (isSilent(deck.element.src) || deck !== this.active || deck.element.ended) return
      // Déverrouillage (play() puis pause() dans le geste) suivi d'une vraie lecture : l'élément
      // rejoue déjà, ce n'est pas une pause.
      if (!deck.element.paused) return
      // Rechargement après une coupure réseau : c'est l'app qui recharge, pas une pause.
      if (!this.wantPlaying || !deck.track || this.recovery) return
      this.systemPause('pause imposée par le système')
    })
    deck.element.addEventListener('play', () => {
      // Reprise par le système (fin d'interruption iOS) : l'app se remet en lecture avec lui.
      if (isSilent(deck.element.src) || deck !== this.active || !deck.track || this.wantPlaying) return
      // Déverrouillage (play() puis pause() aussitôt) : l'élément est déjà reparti en pause.
      if (deck.element.paused) return
      // Pause demandée (écran verrouillé, casque, app) : au déverrouillage, iOS relance parfois un
      // morceau mis en pause pendant que l'écran était éteint. Seule une interruption peut
      // repartir d'elle-même (D-072).
      if (!this.interrupted) {
        this.diagnostic('relance par iOS refusée : pause demandée')
        deck.element.pause()
        return
      }
      this.wantPlaying = true
      this.interrupted = null
      this.diagnostic('reprise par le système')
      void this.wakeContext()
      if (deck.gain.gain.value < 0.999) deck.rampGain(1, START_FADE_S)
      this.events.onPlayingChange(true)
      this.arm()
    })
    deck.element.addEventListener('playing', () => {
      if (deck !== this.active) return
      if (this.recovery?.trackId === deck.track?.id) this.recovery = null
      this.stall = null
    })
    deck.element.addEventListener('error', () => {
      if (isSilent(deck.element.src)) return
      if (deck !== this.active || !deck.track) return
      // Code du MediaError (1 abandon, 2 réseau, 3 décodage, 4 format non pris en charge) : certains
      // navigateurs (télés) donnent un message vide, le code seul permet le diagnostic.
      const error = deck.element.error
      // Coupure réseau (tunnel, zone blanche) : on recharge le même morceau à la même position,
      // au lieu de passer au suivant (qui échouerait aussi : trois sauts puis l'arrêt).
      if (error?.code === MediaError.MEDIA_ERR_NETWORK && this.wantPlaying) {
        this.recoverNetwork(deck)
        return
      }
      const codes = [
        '',
        t('lecture abandonnée', 'playback aborted'),
        t('erreur réseau', 'network error'),
        t('décodage impossible', 'decoding failed'),
        t('format non pris en charge', 'unsupported format'),
      ]
      const reason = error
        ? error.message ||
          codes[error.code] ||
          t(`erreur ${String(error.code)}`, `error ${String(error.code)}`)
        : ''
      this.events.onError(
        deck.track,
        `${reason || t('Fichier illisible', 'Unreadable file')}${error ? ` (code ${String(error.code)})` : ''}`,
      )
    })
  }
}

let silent: string | null = null

/** L'élément ne contient que le silence de déverrouillage (aucun morceau chargé). */
function isSilent(src: string): boolean {
  // Comparaison exacte : un futur morceau hors ligne pourrait aussi être une adresse blob:.
  return (silent !== null && src === silent) || src.startsWith('data:')
}

/** 0,05 s de silence en WAV (adresse blob:), pour déverrouiller un élément audio sur iOS. */
function silentWav(): string {
  if (silent) return silent
  const rate = 8000
  const samples = rate / 20
  const bytes = new Uint8Array(44 + samples * 2)
  const view = new DataView(bytes.buffer)
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples * 2, true)
  // Adresse blob: (et non data:) : la CSP de production n'autorise que 'self' et blob: pour
  // les médias ; une URI data: y était bloquée et le déverrouillage iOS échouait (D-044).
  silent = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
  return silent
}
