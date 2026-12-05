/**
 * Historique d'écoute : « précédent » revient au morceau réellement joué avant, même quand la
 * file a été remplacée entre-temps (clic sur un morceau de l'accueil après « Lire ensuite »).
 */
export interface HistoryTrack {
  id: number
}

const MAX_HISTORY = 20

/** Stockage minimal (localStorage en vrai, rien dans les tests). */
export interface HistoryStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export class PlayHistory<T extends HistoryTrack> {
  private items: T[] = []
  private current: T | null = null

  /**
   * Avec un stockage : l'historique survit à un rechargement (iOS recharge une PWA restée en
   * arrière-plan ; « précédent » doit continuer à marcher).
   */
  constructor(
    private readonly storage: HistoryStorage | null = null,
    private readonly key = 'musix-history',
  ) {
    try {
      const raw = storage?.getItem(key)
      if (raw) {
        const saved = JSON.parse(raw) as { items?: T[]; current?: T | null }
        this.items = Array.isArray(saved.items) ? saved.items.slice(-MAX_HISTORY) : []
        this.current = saved.current ?? null
      }
    } catch {
      this.items = [] // historique illisible : on repart de zéro, sans bloquer la lecture
    }
  }

  private save(): void {
    try {
      this.storage?.setItem(this.key, JSON.stringify({ items: this.items, current: this.current }))
    } catch {
      // stockage plein ou interdit (navigation privée) : l'historique reste en mémoire
    }
  }

  /** Un morceau commence. `back` : on y revient via « précédent » (ne pas empiler l'actuel). */
  started(track: T, back = false): void {
    if (this.current && this.current.id !== track.id && !back) {
      this.items.push(this.current)
      if (this.items.length > MAX_HISTORY) this.items.shift()
    }
    this.current = track
    this.save()
  }

  /** Morceau joué avant l'actuel (retiré de l'historique), ou null. */
  takePrevious(): T | null {
    while (this.items.length) {
      const item = this.items.pop() as T
      if (item.id !== this.current?.id) {
        this.save()
        return item
      }
    }
    this.save()
    return null
  }

  /** Morceau joué avant l'actuel, sans le retirer (aperçu du swipe). */
  peekPrevious(): T | null {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i] as T
      if (item.id !== this.current?.id) return item
    }
    return null
  }

  get size(): number {
    return this.items.length
  }
}

/** Où retrouver le morceau précédent dans la file : juste avant, ailleurs, ou à réinsérer. */
export function previousPlacement(
  queueIds: readonly number[],
  index: number,
  trackId: number,
): { kind: 'jump'; index: number } | { kind: 'insert' } {
  if (queueIds[index - 1] === trackId) return { kind: 'jump', index: index - 1 }
  for (let i = index - 1; i >= 0; i--) if (queueIds[i] === trackId) return { kind: 'jump', index: i }
  return { kind: 'insert' }
}
