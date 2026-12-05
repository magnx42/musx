/**
 * Couleur d'ambiance tirée de la pochette, bridée en OKLCH pour rester lisible (contraste AA
 * du texte blanc sur l'accent) et cohérente avec la palette Tokyo Night.
 */

export interface Oklch {
  l: number
  c: number
  h: number
}

function srgbToLinear(v: number): number {
  const c = v / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function rgbToOklch(r: number, g: number, b: number): Oklch {
  const lr = srgbToLinear(r)
  const lg = srgbToLinear(g)
  const lb = srgbToLinear(b)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const C = Math.hypot(A, B)
  const H = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360
  return { l: L, c: C, h: H }
}

/** Repli : magenta de la palette (#C724B1). */
export const FALLBACK_ACCENT: Oklch = { l: 0.581, c: 0.237, h: 334.7 }

function linearToSrgb(v: number): number {
  const c = Math.max(0, Math.min(1, v))
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055))
}

export function oklchToRgb({ l, c, h }: Oklch): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    linearToSrgb(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
    linearToSrgb(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
    linearToSrgb(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_),
  ]
}

/** Contraste WCAG du blanc sur une couleur. */
export function contrastWithWhite(color: Oklch): number {
  const [r, g, b] = oklchToRgb(color)
  const y = 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
  return 1.05 / (y + 0.05)
}

export const MIN_CONTRAST = 4.5

/** Bornes : saturé pour exister, et assez sombre pour du texte blanc (AA, 4,5:1 vérifié). */
export function clampAccent(color: Oklch): Oklch {
  if (color.c < 0.04) return FALLBACK_ACCENT // pochette quasi grise : l'accent par défaut
  const clamped = {
    l: Math.min(0.66, Math.max(0.42, color.l)),
    c: Math.min(0.2, Math.max(0.1, color.c)),
    h: color.h,
  }
  // On assombrit jusqu'au contraste AA du texte blanc (le jaune, très lumineux, en a besoin).
  while (contrastWithWhite(clamped) < MIN_CONTRAST && clamped.l > 0.3) clamped.l -= 0.01
  return clamped
}

export function toCss({ l, c, h }: Oklch, alpha?: number): string {
  const base = `${l.toFixed(3)} ${c.toFixed(3)} ${h.toFixed(1)}`
  return alpha === undefined ? `oklch(${base})` : `oklch(${base} / ${alpha})`
}

/**
 * Couleur dominante « vivante » : moyenne pondérée par la saturation des pixels d'une pochette
 * réduite à 24×24 (les gris et les noirs pèsent peu).
 */
export function dominantColor(pixels: Uint8ClampedArray): Oklch {
  let r = 0
  let g = 0
  let b = 0
  let weight = 0
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const pr = pixels[i] ?? 0
    const pg = pixels[i + 1] ?? 0
    const pb = pixels[i + 2] ?? 0
    const max = Math.max(pr, pg, pb)
    const min = Math.min(pr, pg, pb)
    const saturation = max === 0 ? 0 : (max - min) / max
    const brightness = max / 255
    const w = saturation * saturation * brightness + 0.002
    r += pr * w
    g += pg * w
    b += pb * w
    weight += w
  }
  if (weight === 0) return FALLBACK_ACCENT
  return rgbToOklch(r / weight, g / weight, b / weight)
}

export async function accentFromImage(url: string): Promise<Oklch> {
  const image = new Image()
  image.decoding = 'async'
  image.src = url
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = 24
  canvas.height = 24
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return FALLBACK_ACCENT
  context.drawImage(image, 0, 0, 24, 24)
  return clampAccent(dominantColor(context.getImageData(0, 0, 24, 24).data))
}
