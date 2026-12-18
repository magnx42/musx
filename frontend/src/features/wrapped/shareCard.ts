/**
 * Carte de la rétro en image (1080 × 1920, format story) : dessinée sur un canvas, partagée par
 * la feuille de partage du téléphone, ou téléchargée sur ordinateur.
 */
import { locale, t } from '@/lib/i18n'
import type { Wrapped } from '@/lib/types'

import { keyName, longMinutes, peakHour, type Persona } from './story'

const W = 1080
const H = 1920
const DISPLAY = '"Bricolage Grotesque Variable", "Geist Variable", system-ui, sans-serif'
const TEXT = '"Geist Variable", system-ui, sans-serif'

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      resolve(img)
    }
    img.onerror = () => {
      resolve(null)
    }
    img.src = url
  })
}

/** Coupe un texte trop long avec « … » pour tenir dans `max` pixels. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let out = text
  while (out.length > 1 && ctx.measureText(`${out}…`).width > max) out = out.slice(0, -1)
  return `${out.trimEnd()}…`
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export async function renderCard(w: Wrapped, persona: Persona): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas indisponible')
  await Promise.all([
    document.fonts.load(`700 120px ${DISPLAY}`).catch(() => undefined),
    document.fonts.load(`500 40px ${TEXT}`).catch(() => undefined),
  ])

  // Fond : nuit profonde, deux halos (magenta, violet) et une roue de sillons.
  ctx.fillStyle = '#0b0820'
  ctx.fillRect(0, 0, W, H)
  const glow = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, 'rgba(11,8,32,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  }
  glow(900, 260, 900, 'rgba(199,36,177,0.55)')
  glow(120, 1500, 1000, 'rgba(91,42,134,0.7)')
  glow(700, 1900, 700, 'rgba(255,126,227,0.25)')
  ctx.strokeStyle = 'rgba(255,255,255,0.05)'
  ctx.lineWidth = 2
  for (let r = 120; r < 900; r += 18) {
    ctx.beginPath()
    ctx.arc(980, 380, r, 0, Math.PI * 2)
    ctx.stroke()
  }

  const x = 90
  ctx.fillStyle = 'rgba(255,255,255,0.75)'
  ctx.font = `600 34px ${TEXT}`
  ctx.fillText(t(`musX · RÉTRO ${String(w.year)}`, `musX · ${String(w.year)} REWIND`), x, 150)

  ctx.fillStyle = 'rgba(255,255,255,0.7)'
  ctx.font = `500 36px ${TEXT}`
  ctx.fillText(t('Ton profil', 'Your profile'), x, 330)
  ctx.fillStyle = '#ffffff'
  ctx.font = `800 150px ${DISPLAY}`
  const words = persona.title.split(' ')
  let line = ''
  let y = 480
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (ctx.measureText(next).width > W - 2 * x && line) {
      ctx.fillText(line, x, y)
      y += 140
      line = word
    } else line = next
  }
  ctx.fillText(line, x, y)
  ctx.font = `500 40px ${TEXT}`
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.fillText(fit(ctx, persona.line, W - 2 * x), x, y + 80)

  // Le compteur.
  y += 260
  ctx.fillStyle = '#FF7EE3'
  ctx.font = `800 190px ${DISPLAY}`
  ctx.fillText(w.minutes.toLocaleString(locale()), x, y)
  ctx.fillStyle = '#ffffff'
  ctx.font = `600 46px ${TEXT}`
  ctx.fillText(
    t(`minutes d’écoute · ${longMinutes(w.minutes)}`, `minutes listened · ${longMinutes(w.minutes)}`),
    x,
    y + 70,
  )

  // Deux colonnes : artistes et sons.
  y += 190
  const col = (W - 2 * x - 60) / 2
  const list = (title: string, items: string[], left: number) => {
    ctx.fillStyle = 'rgba(255,255,255,0.6)'
    ctx.font = `600 30px ${TEXT}`
    ctx.fillText(title.toUpperCase(), left, y)
    items.slice(0, 5).forEach((item, i) => {
      ctx.fillStyle = '#FF7EE3'
      ctx.font = `800 44px ${DISPLAY}`
      ctx.fillText(String(i + 1), left, y + 80 + i * 72)
      ctx.fillStyle = '#ffffff'
      ctx.font = `600 38px ${TEXT}`
      ctx.fillText(fit(ctx, item, col - 60), left + 56, y + 80 + i * 72)
    })
  }
  list(
    t('Top artistes', 'Top artists'),
    w.top_artists.map((a) => a.name),
    x,
  )
  list(
    t('Top sons', 'Top tracks'),
    w.top_tracks.map((s) => s.track.title),
    x + col + 60,
  )

  // Pochette du son n°1 + chiffres du DJ.
  y += 470
  const top = w.top_tracks[0]?.track
  const coverUrl = top?.cover_url ?? top?.cover_small_url
  const cover = coverUrl ? await loadImage(coverUrl) : null
  roundRect(ctx, x, y, 240, 240, 28)
  ctx.save()
  ctx.clip()
  if (cover) ctx.drawImage(cover, x, y, 240, 240)
  else {
    ctx.fillStyle = 'rgba(255,255,255,0.1)'
    ctx.fill()
  }
  ctx.restore()
  const peak = peakHour(w.hours)
  const facts: [string, string][] = [
    [t('Tempo', 'Tempo'), w.bpm ? `${String(Math.round(w.bpm))} BPM` : '–'],
    [t('Tonalité', 'Key'), w.keys[0] ? `${w.keys[0].camelot} · ${keyName(w.keys[0].camelot)}` : '–'],
    [t('Heure de pointe', 'Peak hour'), peak === null ? '–' : t(`${String(peak)} h`, `${String(peak)}:00`)],
  ]
  facts.forEach(([label, value], i) => {
    const fy = y + 50 + i * 80
    ctx.fillStyle = 'rgba(255,255,255,0.6)'
    ctx.font = `600 26px ${TEXT}`
    ctx.fillText(label.toUpperCase(), x + 290, fy - 8)
    ctx.fillStyle = '#ffffff'
    ctx.font = `700 40px ${TEXT}`
    ctx.fillText(fit(ctx, value, W - x - 290 - x), x + 290, fy + 36)
  })

  ctx.fillStyle = 'rgba(255,255,255,0.5)'
  ctx.font = `500 28px ${TEXT}`
  ctx.fillText(
    t(
      `${w.plays.toLocaleString(locale())} écoutes · ${String(w.artists)} artistes`,
      `${w.plays.toLocaleString(locale())} plays · ${String(w.artists)} artists`,
    ),
    x,
    H - 90,
  )

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('image impossible'))
    }, 'image/png')
  })
}

/** Pochette de la playlist « Mix <année> » (carrée) : l'année en grand sur les sillons. */
export async function renderMixCover(year: number): Promise<File> {
  const size = 1080
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas indisponible')
  await document.fonts.load(`800 120px ${DISPLAY}`).catch(() => undefined)
  ctx.fillStyle = '#0b0820'
  ctx.fillRect(0, 0, size, size)
  const glow = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, 'rgba(11,8,32,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, size, size)
  }
  glow(900, 140, 900, 'rgba(199,36,177,0.85)')
  glow(60, 1000, 850, 'rgba(91,42,134,0.95)')
  ctx.strokeStyle = 'rgba(255,255,255,0.1)'
  ctx.lineWidth = 3
  for (let r = 110; r < 1000; r += 26) {
    ctx.beginPath()
    ctx.arc(880, 220, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.fillStyle = '#FF7EE3'
  ctx.font = `800 150px ${DISPLAY}`
  ctx.fillText('Mix', 80, 660)
  ctx.fillStyle = '#ffffff'
  // L'année remplit la largeur, quelle que soit la police réellement chargée.
  ctx.font = `800 400px ${DISPLAY}`
  const scale = (size - 160) / ctx.measureText(String(year)).width
  ctx.font = `800 ${String(Math.round(400 * Math.min(scale, 1.1)))}px ${DISPLAY}`
  ctx.fillText(String(year), 72, 980)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b)
      else reject(new Error('image impossible'))
    }, 'image/png')
  })
  return new File([blob], `mix-${String(year)}.png`, { type: 'image/png' })
}

/** Partage l'image (téléphone) ou la télécharge (ordinateur). */
export async function shareCard(
  w: Wrapped,
  persona: Persona,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = await renderCard(w, persona)
  const name = `musx-retro-${String(w.year)}.png`
  const file = new File([blob], name, { type: 'image/png' })
  // Firefox ordinateur n'a pas `canShare` : on télécharge.
  if ('canShare' in navigator && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: t(`Ma rétro ${String(w.year)}`, `My ${String(w.year)} rewind`),
      })
      return 'shared'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
      throw error
    }
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 5000)
  return 'downloaded'
}
