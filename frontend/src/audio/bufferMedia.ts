/**
 * Lecteur « par extraits » pour les appareils dont l'élément <audio> ne charge rien (D-055 :
 * télé Chrome 111 « SurfMaster », ARM) alors que Web Audio y fonctionne.
 *
 * Il imite la petite partie de HTMLMediaElement dont le moteur se sert (src, currentTime, play,
 * pause, événements loadedmetadata / seeked / ended / error…) : le moteur, l'automix et leurs
 * effets restent identiques. Le son arrive du serveur en extraits PCM de 10 s (`/api/pcm`), déjà
 * à la fréquence de l'AudioContext, joués bout à bout à l'échantillon près sur l'horloge audio.
 *
 * Pas de time-stretch : changer la vitesse d'un AudioBufferSourceNode change aussi la hauteur.
 * `playbackRate` est donc ignoré (le serveur ne prévoit pas de beatmatch entre tempos différents
 * pour ce lecteur).
 */

import { t } from '@/lib/i18n'

const CHUNK_S = 10
/** Extraits préparés d'avance (au-delà de celui en cours). */
const AHEAD = 2
/** Marge avant le premier son (le temps de programmer la lecture). */
const START_LEAD_S = 0.05

interface MediaErrorLike {
  code: number
  message: string
}

export class BufferMedia extends EventTarget {
  /** Sortie à brancher dans le graphe du deck (à la place d'un MediaElementAudioSourceNode). */
  readonly output: GainNode
  readonly dataset: Record<string, string> = {}
  preload = 'auto'
  preservesPitch = true
  playbackRate = 1
  /** Même interface que <audio> (choix du lecteur affiché par iOS) ; sans effet ici. */
  muted = false
  paused = true
  ended = false
  error: MediaErrorLike | null = null
  readyState = 0
  networkState = 0
  duration = Number.NaN

  private readonly context: AudioContext
  private url = ''
  /** Position à l'arrêt ; en lecture, position jouée à l'instant `anchor` de l'horloge audio. */
  private offset = 0
  private anchor = 0
  /** En lecture, en attente de l'extrait à jouer (la position ne court pas). */
  private waiting = false
  private chunks = new Map<number, Promise<AudioBuffer>>()
  private buffers = new Map<number, AudioBuffer>()
  private sources = new Map<number, AudioBufferSourceNode>()
  private timer: number | undefined
  /** Changement de source : les réponses de l'ancienne sont ignorées. */
  private generation = 0
  /** Lecture lancée / arrêtée, seek à l'arrêt : seul le dernier compte. */
  private playGeneration = 0
  private seekGeneration = 0

  constructor(context: AudioContext) {
    super()
    this.context = context
    this.output = context.createGain()
  }

  get src(): string {
    return this.url
  }

  set src(value: string) {
    this.reset()
    this.url = value
  }

  removeAttribute(name: string) {
    if (name === 'src') this.src = ''
  }

  setAttribute(name: string, value: string) {
    this.dataset[name] = value
  }

  get currentTime(): number {
    if (this.paused || this.waiting) return this.offset
    const time = this.offset + Math.max(0, this.context.currentTime - this.anchor)
    return Number.isFinite(this.duration) ? Math.min(time, this.duration) : time
  }

  set currentTime(value: number) {
    const target = Math.max(0, Number.isFinite(this.duration) ? Math.min(value, this.duration) : value)
    this.ended = false
    if (this.paused) {
      this.offset = target
      const seek = ++this.seekGeneration
      this.fetchChunk(this.chunkAt(target)).then(
        () => {
          if (seek === this.seekGeneration) this.emit('seeked')
        },
        (error: unknown) => {
          this.fail(error)
        },
      )
      return
    }
    void this.startAt(target).then(() => {
      this.emit('seeked')
    })
  }

  load() {
    const url = this.url
    this.reset()
    this.url = url
    if (!url) return
    if (isSilent(url)) {
      // Silence de déverrouillage (iOS) : sans objet ici, l'AudioContext suffit.
      this.duration = 0.05
      this.readyState = 4
      this.emit('loadedmetadata')
      this.emit('canplay')
      return
    }
    this.networkState = 2
    const generation = this.generation
    this.fetchChunk(this.chunkAt(this.offset)).then(
      () => {
        if (generation !== this.generation) return
        this.readyState = 4
        this.networkState = 1
        this.emit('loadedmetadata')
        this.emit('canplay')
      },
      (error: unknown) => {
        if (generation === this.generation) this.fail(error)
      },
    )
  }

  async play(): Promise<void> {
    if (!this.paused) return
    this.paused = false
    this.ended = false
    this.emit('play')
    if (isSilent(this.url)) return
    await this.startAt(this.offset)
  }

  pause() {
    if (this.paused) return
    this.offset = this.currentTime
    this.paused = true
    this.waiting = false
    this.playGeneration++
    this.stopSources()
    this.emit('pause')
  }

  // --- interne ---------------------------------------------------------------------------

  private async startAt(position: number) {
    const generation = ++this.playGeneration
    this.stopSources()
    this.offset = position
    this.waiting = true
    try {
      await this.fetchChunk(this.chunkAt(position))
    } catch (error) {
      if (generation === this.playGeneration) this.fail(error)
      return
    }
    if (generation !== this.playGeneration || this.paused) return
    if (this.context.state !== 'running') await this.context.resume().catch(() => undefined)
    this.anchor = this.context.currentTime + START_LEAD_S
    this.waiting = false
    this.pump()
    window.clearInterval(this.timer)
    this.timer = window.setInterval(() => {
      this.pump()
    }, 250)
    this.emit('playing')
  }

  /** Programme les extraits prêts, prépare les suivants, libère les passés, détecte la fin. */
  private pump() {
    if (this.paused || this.waiting) return
    const now = this.context.currentTime
    const position = this.currentTime
    if (Number.isFinite(this.duration) && position >= this.duration - 0.02) {
      this.offset = this.duration
      this.paused = true
      this.ended = true
      this.stopSources()
      this.emit('pause')
      this.emit('ended')
      return
    }
    const current = this.chunkAt(position)
    for (let index = current; index <= current + AHEAD; index++) {
      if (index * CHUNK_S >= (Number.isFinite(this.duration) ? this.duration : Infinity)) break
      this.fetchChunk(index).catch(() => undefined)
      const buffer = this.buffers.get(index)
      if (!buffer || this.sources.has(index)) continue
      // Instant (horloge audio) où commence cet extrait, et point de départ dedans.
      let when = this.anchor + (index * CHUNK_S - this.offset)
      let skip = 0
      if (when < now) {
        // Extrait en cours (premier) ou arrivé en retard : on y entre au bon endroit.
        skip = now - when
        when = now
      }
      if (skip >= buffer.duration) continue
      const source = this.context.createBufferSource()
      source.buffer = buffer
      source.connect(this.output)
      source.start(when, skip)
      // Gardée jusqu'à l'éviction (et non retirée à sa fin) : pile à la jonction, une position
      // arrondie juste avant la frontière la reprogrammerait pour ses derniers échantillons (clic).
      this.sources.set(index, source)
    }
    // Mémoire : seulement l'extrait précédent (seek court en arrière) et ceux à venir.
    for (const index of [...this.chunks.keys()]) {
      if (index < current - 1 || index > current + AHEAD + 1) {
        this.chunks.delete(index)
        this.buffers.delete(index)
      }
    }
    for (const [index, source] of [...this.sources]) {
      if (index < current - 1) {
        source.disconnect()
        this.sources.delete(index)
      }
    }
  }

  private fetchChunk(index: number): Promise<AudioBuffer> {
    const known = this.chunks.get(index)
    if (known) return known
    const url = this.url
    const params = new URLSearchParams({
      path: url.replace(/^https?:\/\/[^/]+/, ''),
      start: String(index * CHUNK_S),
      duration: String(CHUNK_S),
      rate: String(this.context.sampleRate),
    })
    const load = async () => {
      const response = await fetch(`/api/pcm?${params.toString()}`, {
        credentials: 'same-origin',
        redirect: 'manual',
      })
      if (!response.ok)
        throw new Error(
          t(
            `extrait audio indisponible (${String(response.status)})`,
            `audio chunk unavailable (${String(response.status)})`,
          ),
        )
      const total = Number(response.headers.get('X-Media-Duration'))
      if (total > 0 && this.url === url) this.duration = total
      const buffer = await this.context.decodeAudioData(await response.arrayBuffer())
      if (this.url === url && this.chunks.get(index) === promise) this.buffers.set(index, buffer)
      return buffer
    }
    const promise: Promise<AudioBuffer> = load()
    this.chunks.set(index, promise)
    promise.catch(() => {
      if (this.chunks.get(index) === promise) this.chunks.delete(index)
    })
    return promise
  }

  private chunkAt(position: number): number {
    return Math.max(0, Math.floor(position / CHUNK_S))
  }

  private stopSources() {
    window.clearInterval(this.timer)
    this.timer = undefined
    for (const source of this.sources.values()) {
      try {
        source.stop()
      } catch {
        // pas encore démarré : rien à arrêter
      }
      source.disconnect()
    }
    this.sources.clear()
  }

  private reset() {
    this.generation++
    this.playGeneration++
    this.seekGeneration++
    this.stopSources()
    this.chunks.clear()
    this.buffers.clear()
    this.url = ''
    this.offset = 0
    this.paused = true
    this.waiting = false
    this.ended = false
    this.error = null
    this.readyState = 0
    this.networkState = 0
    this.duration = Number.NaN
  }

  private fail(error: unknown) {
    this.waiting = false
    this.error = { code: 2, message: error instanceof Error ? error.message : String(error) }
    this.networkState = 3
    this.emit('error')
  }

  private emit(type: string) {
    this.dispatchEvent(new Event(type))
  }
}

function isSilent(url: string): boolean {
  return url.startsWith('blob:') || url.startsWith('data:')
}
