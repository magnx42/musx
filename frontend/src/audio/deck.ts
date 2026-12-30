import { t } from '@/lib/i18n'
import type { Track } from '@/lib/types'

import { BufferMedia } from './bufferMedia'

import { usefulEnd, usefulStart } from './transition'

/** Valeurs neutres des effets (EQ en dB, filtres en Hz, envoi d'écho 0..1). */
export const NEUTRAL = { low: 0, mid: 0, high: 0, highpass: 20, lowpass: 20000, echo: 0 } as const

/**
 * Un « deck » : un élément <audio> (faible mémoire, lecture en arrière-plan, contrôles de l'écran
 * verrouillé) branché dans le graphe Web Audio :
 *
 *   source → normalisation → EQ 3 bandes → passe-haut → passe-bas → gain de deck → master
 *                                                               ↘ envoi d'écho → écho (retour) → master
 *
 * Neutres par défaut ; l'automix les pilote via les automations du plan. L'écho est prélevé
 * avant le gain de deck : sa traîne continue quand le morceau est coupé (echo out).
 */
export class Deck {
  /** Élément <audio>, ou lecteur par extraits sur les appareils où <audio> ne marche pas (D-055). */
  readonly element: HTMLAudioElement | BufferMedia
  readonly normalization: GainNode
  readonly low: BiquadFilterNode
  readonly mid: BiquadFilterNode
  readonly high: BiquadFilterNode
  readonly highpass: BiquadFilterNode
  readonly lowpass: BiquadFilterNode
  readonly gain: GainNode
  readonly echoSend: GainNode
  readonly echoDelay: DelayNode
  private readonly echoFeedback: GainNode
  track: Track | null = null
  /**
   * iOS : l'élément a déjà été lancé (ou relancé) dans un geste de l'utilisateur, donc un
   * `play()` plus tard, hors geste (enchaînement, morceau téléchargé), sera accepté. Faux tant
   * que ce n'est pas prouvé : un élément créé ou chargé hors geste reste bloqué.
   */
  unlocked = false
  /** Normalisation appliquée (réglage « même volume pour tous les sons »). */
  normalize = true
  /** Dernière tentative de déverrouillage (horloge `performance.now()`). */
  unlockTriedAt = -Infinity
  private readonly context: AudioContext

  constructor(context: AudioContext, destination: AudioNode, label: string, buffered = false) {
    this.context = context
    this.normalization = context.createGain()
    let source: AudioNode
    if (buffered) {
      const element = new BufferMedia(context)
      element.dataset.deck = label
      this.element = element
      source = element.output
    } else {
      const element = new Audio()
      element.preload = 'auto'
      element.setAttribute('playsinline', '')
      element.dataset.deck = label
      // preservesPitch : un ajustement de tempo (beatmatch) ne change pas la tonalité.
      element.preservesPitch = true
      this.element = element
      source = context.createMediaElementSource(element)
    }
    this.low = context.createBiquadFilter()
    this.low.type = 'lowshelf'
    this.low.frequency.value = 220
    this.mid = context.createBiquadFilter()
    this.mid.type = 'peaking'
    this.mid.frequency.value = 1000
    this.mid.Q.value = 0.7
    this.high = context.createBiquadFilter()
    this.high.type = 'highshelf'
    this.high.frequency.value = 4000
    this.highpass = context.createBiquadFilter()
    this.highpass.type = 'highpass'
    this.highpass.frequency.value = NEUTRAL.highpass
    this.highpass.Q.value = 0.7
    this.lowpass = context.createBiquadFilter()
    this.lowpass.type = 'lowpass'
    this.lowpass.frequency.value = NEUTRAL.lowpass
    this.lowpass.Q.value = 0.7
    this.gain = context.createGain()
    this.gain.gain.value = 0

    source
      .connect(this.normalization)
      .connect(this.low)
      .connect(this.mid)
      .connect(this.high)
      .connect(this.highpass)
      .connect(this.lowpass)
      .connect(this.gain)
      .connect(destination)

    // Écho calé sur le tempo (le temps de retard est réglé par le plan : un temps de A).
    this.echoSend = context.createGain()
    this.echoSend.gain.value = 0
    this.echoDelay = context.createDelay(4)
    this.echoFeedback = context.createGain()
    this.echoFeedback.gain.value = 0.45
    const echoTone = context.createBiquadFilter()
    echoTone.type = 'highpass'
    echoTone.frequency.value = 350
    this.lowpass.connect(this.echoSend).connect(this.echoDelay)
    this.echoDelay.connect(this.echoFeedback).connect(this.echoDelay)
    this.echoDelay.connect(echoTone).connect(destination)
  }

  /** Paramètre automatisable par son nom dans le plan. */
  param(name: string): AudioParam | null {
    switch (name) {
      case 'gain':
        return this.gain.gain
      case 'low':
        return this.low.gain
      case 'mid':
        return this.mid.gain
      case 'high':
        return this.high.gain
      case 'highpass':
        return this.highpass.frequency
      case 'lowpass':
        return this.lowpass.frequency
      case 'echo':
        return this.echoSend.gain
      default:
        return null
    }
  }

  /** Remet EQ, filtres et écho au neutre (après une transition, ou en l'interrompant). */
  resetEffects(at = this.context.currentTime) {
    for (const [name, value] of Object.entries(NEUTRAL)) {
      const param = this.param(name)
      if (!param) continue
      param.cancelScheduledValues(at)
      param.setValueAtTime(value, at)
    }
  }

  setRate(rate: number) {
    const clamped = Math.max(0.5, Math.min(2, rate))
    if (Math.abs(this.element.playbackRate - clamped) > 1e-5) this.element.playbackRate = clamped
  }

  setEchoTime(seconds: number) {
    this.echoDelay.delayTime.value = Math.max(0.01, Math.min(3.9, seconds))
  }

  get position(): number {
    return this.element.currentTime
  }

  get playing(): boolean {
    return !this.element.paused && !this.element.ended
  }

  /** Fin utile (début du silence final rogné). */
  get end(): number {
    return this.track ? usefulEnd(this.track) : this.element.duration || 0
  }

  get start(): number {
    return this.track ? usefulStart(this.track) : 0
  }

  /**
   * Charge un morceau et se place à `position` (prêt à jouer, sans jouer). `reload` : repart du
   * réseau même si c'est déjà ce fichier (reprise après une coupure de connexion).
   */
  async load(track: Track, position: number, reload = false): Promise<void> {
    this.track = track
    const element = this.element
    // Fichier déjà en erreur : sans rechargement, `loadedmetadata` n'arriverait jamais.
    if (reload || element.error || !element.src.endsWith(track.audio_url)) {
      element.src = track.audio_url
      element.load()
    }
    // Gain calculé par l'analyse (vers -11 LUFS, true peak ≤ -1 dBTP) ; 0 dB sinon.
    this.setNormalization(track.gain_db ?? 0)
    this.resetEffects()
    this.setRate(1)
    await waitFor(element, 'loadedmetadata')
    element.currentTime = position
  }

  /** Gain de normalisation (dB) calculé par l'analyse (phase 4) ; 0 dB en attendant. */
  setNormalization(gainDb: number) {
    const value = this.normalize ? 10 ** (gainDb / 20) : 1
    // En douceur : le réglage peut changer pendant la lecture (pas de clic).
    this.normalization.gain.setTargetAtTime(value, this.context.currentTime, 0.05)
  }

  setGain(value: number, at = this.context.currentTime) {
    this.gain.gain.cancelScheduledValues(at)
    this.gain.gain.setValueAtTime(value, at)
  }

  /** Rampe courte (anti-clic) vers une valeur. */
  rampGain(value: number, seconds: number, at = this.context.currentTime) {
    const param = this.gain.gain
    param.cancelScheduledValues(at)
    param.setValueAtTime(param.value, at)
    param.linearRampToValueAtTime(value, at + seconds)
  }

  curveGain(curve: Float32Array, seconds: number, at = this.context.currentTime) {
    const param = this.gain.gain
    param.cancelScheduledValues(at)
    param.setValueCurveAtTime(curve, at, Math.max(seconds, 0.01))
  }

  /**
   * Un seul lecteur visible par iOS (D-069). L'écran verrouillé suit l'élément touché en dernier,
   * même en pause, et ignore `mediaSession.playbackState` : le morceau suivant, préchargé et
   * arrêté, y affichait « en pause » pendant que l'autre deck jouait. WebKit écarte un élément
   * `muted` de ce choix ; il ne sonnait pas de toute façon.
   */
  setVisibleToSystem(visible: boolean) {
    if (this.element.muted === visible) this.element.muted = !visible
  }

  async play(): Promise<void> {
    // Avant play() : rétablir le son d'un élément qui joue peut le mettre en pause sur iOS.
    this.setVisibleToSystem(true)
    try {
      await this.element.play()
      this.unlocked = true
    } catch (error) {
      if (isNotAllowed(error)) this.unlocked = false
      throw error
    }
  }

  /**
   * Remet cet élément en tête des lecteurs d'iOS (D-071). Un bouton de l'écran verrouillé est
   * envoyé au dernier lecteur démarré, et le contexte audio en est un (`audioSession` =
   * `playback`) : s'il passe devant, suivant / précédent sont perdus et « pause » ne suspend que
   * lui. Rappeler `play()` sur un élément qui joue déjà ne change rien au son, seulement l'ordre.
   */
  claimSystemControls() {
    if (!this.playing || this.element instanceof BufferMedia) return
    this.element.play().catch(() => undefined)
  }

  pause() {
    this.element.pause()
  }

  /** Arrête et libère le flux réseau (le prochain chargement repart de zéro). */
  unload() {
    this.element.pause()
    this.setVisibleToSystem(false)
    this.setGain(0)
    this.resetEffects()
    this.setRate(1)
    this.track = null
    this.element.removeAttribute('src')
    this.element.load()
  }
}

/** Lecture refusée par le navigateur faute de geste de l'utilisateur (iOS surtout). */
export function isNotAllowed(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotAllowedError'
}

function waitFor(
  element: HTMLAudioElement | BufferMedia,
  event: 'loadedmetadata' | 'canplay',
): Promise<void> {
  if (event === 'loadedmetadata' && element.readyState >= HTMLMediaElement.HAVE_METADATA) {
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const onOk = () => {
      cleanup()
      resolve()
    }
    const onError = () => {
      cleanup()
      reject(new Error(element.error?.message ?? t('Lecture impossible', 'Playback failed')))
    }
    const cleanup = () => {
      element.removeEventListener(event, onOk)
      element.removeEventListener('error', onError)
    }
    element.addEventListener(event, onOk)
    element.addEventListener('error', onError)
  })
}
