/** Paroles synchronisées au format LRC (« [mm:ss.xx] texte »). */

export interface LyricLine {
  time: number
  text: string
}

const TIMESTAMP = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g

export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(TIMESTAMP)]
    if (stamps.length === 0) continue
    const text = raw.replace(TIMESTAMP, '').trim()
    // Une ligne peut porter plusieurs horodatages (refrain répété).
    for (const stamp of stamps) {
      const minutes = Number(stamp[1])
      const seconds = Number((stamp[2] ?? '0').replace(':', '.'))
      if (Number.isFinite(minutes) && Number.isFinite(seconds)) {
        lines.push({ time: minutes * 60 + seconds, text })
      }
    }
  }
  return lines.sort((a, b) => a.time - b.time)
}

/** Index de la ligne active à `position` (recherche dichotomique) ; -1 avant la première. */
export function activeLine(lines: readonly LyricLine[], position: number): number {
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if ((lines[mid]?.time ?? Infinity) <= position) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}
