import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { sinceLabel } from '@/features/social/since'
import type { Track } from '@/lib/types'
import { usePlayer } from '@/stores/player'

const request = vi.fn<(...args: unknown[]) => Promise<undefined>>(() => Promise.resolve(undefined))
vi.mock('@/lib/api', () => ({ request: (...args: unknown[]) => request(...args) }))

const { PRESENCE_HEARTBEAT_MS, useListeningPresence } = await import('./presence')

const track = (id: number) => ({ id, title: `T${String(id)}`, duration_s: 200 }) as Track

function sent(): unknown[] {
  return request.mock.calls.map((call) => JSON.parse((call[1] as { body: string }).body) as unknown)
}

describe('écoute partagée avec les amis', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    request.mockClear()
    usePlayer.setState({ queue: [], index: 0, playing: false, position: 0 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('signale morceau et lecture / pause, pas chaque seconde', () => {
    const { unmount } = renderHook(() => {
      useListeningPresence(true)
    })
    expect(request).not.toHaveBeenCalled() // rien en lecture
    usePlayer.getState().replaceQueue([track(1), track(2)], 0, null)
    usePlayer.setState({ playing: true })
    usePlayer.setState({ position: 1 })
    usePlayer.setState({ position: 2 })
    usePlayer.setState({ index: 1, position: 0 })
    usePlayer.setState({ playing: false, position: 30 })
    expect(sent()).toEqual([
      // File chargée en pause : rien tant que la lecture n'a pas démarré.
      { track_id: 1, playing: true, position: 0 },
      { track_id: 2, playing: true, position: 0 },
      { track_id: 2, playing: false, position: 30 },
    ])
    // En pause : pas de battement.
    vi.advanceTimersByTime(PRESENCE_HEARTBEAT_MS * 2)
    expect(request).toHaveBeenCalledTimes(3)
    usePlayer.setState({ playing: true })
    vi.advanceTimersByTime(PRESENCE_HEARTBEAT_MS)
    expect(request).toHaveBeenCalledTimes(5)
    // Vider la file après avoir joué : les amis ne voient plus rien.
    usePlayer.setState({ queue: [], playing: false })
    expect(sent().at(-1)).toEqual({ track_id: null, playing: false, position: 30 })
    unmount()
    usePlayer.setState({ index: 0 })
    expect(request).toHaveBeenCalledTimes(6)
  })

  it('coupé : rien ne part', () => {
    usePlayer.getState().replaceQueue([track(1)], 0, null)
    usePlayer.setState({ playing: true })
    renderHook(() => {
      useListeningPresence(false)
    })
    usePlayer.setState({ playing: false })
    vi.advanceTimersByTime(PRESENCE_HEARTBEAT_MS * 3)
    expect(request).not.toHaveBeenCalled()
  })

  it('dit depuis quand un ami a écouté', () => {
    const at = Date.parse('2026-12-16T12:00:00Z')
    expect(sinceLabel('2026-12-16T11:59:30Z', at)).toBe('à l’instant')
    expect(sinceLabel('2026-12-16T11:35:00Z', at)).toBe('il y a 25 min')
    expect(sinceLabel('2026-12-16T09:00:00Z', at)).toBe('il y a 3 h')
    expect(sinceLabel('2026-12-15T10:00:00Z', at)).toBe('hier')
    expect(sinceLabel('2026-12-12T12:00:00Z', at)).toBe('il y a 4 j')
  })
})
