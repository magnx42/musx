import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, GatewayAuthError, readCsrfCookie, request } from './api'

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  document.cookie = 'musix_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/'
})

describe('readCsrfCookie', () => {
  it('lit le cookie CSRF parmi d’autres', () => {
    expect(readCsrfCookie('a=1; musix_csrf=abc%3D; b=2')).toBe('abc=')
  })

  it('accepte le nom préfixé __Host-', () => {
    expect(readCsrfCookie('__Host-musix_csrf=tok')).toBe('tok')
  })

  it('renvoie null sans cookie', () => {
    expect(readCsrfCookie('a=1')).toBeNull()
  })
})

describe('request', () => {
  it('n’envoie pas de jeton CSRF sur un GET', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ ok: true }))
    await request('/api/x')
    const init = fetchMock.mock.calls[0]?.[1]
    expect(new Headers(init?.headers).has('X-CSRF-Token')).toBe(false)
    expect(init?.redirect).toBe('manual')
  })

  it('envoie le jeton du cookie sur un POST', async () => {
    document.cookie = 'musix_csrf=tok123; path=/'
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ ok: true }))
    await request('/api/x', { method: 'POST', body: '{}' })
    const init = fetchMock.mock.calls[0]?.[1]
    expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('tok123')
  })

  it('récupère un jeton CSRF s’il manque', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ csrf_token: 'fresh' }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
    await request('/api/x', { method: 'POST' })
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/auth/csrf')
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get('X-CSRF-Token')).toBe('fresh')
  })

  it('transforme une redirection (Cloudflare Access) en GatewayAuthError', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 302 }))
    await expect(request('/api/x')).rejects.toBeInstanceOf(GatewayAuthError)
  })

  it('remonte le message d’erreur de l’API', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ detail: 'Identifiants invalides' }, { status: 401 }),
    )
    const error = await request('/api/x').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(401)
    expect((error as ApiError).message).toBe('Identifiants invalides')
  })

  it('gère une réponse 204', async () => {
    document.cookie = 'musix_csrf=tok; path=/'
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
    await expect(request('/api/x', { method: 'POST' })).resolves.toBeUndefined()
  })
})
