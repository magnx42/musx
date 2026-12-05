/**
 * Client HTTP de l'API musix.
 * - Jeton CSRF double-submit envoyé en en-tête sur toute méthode non sûre.
 * - `redirect: 'manual'` : une redirection (ex. session Cloudflare Access expirée)
 *   remonte comme une erreur explicite au lieu d'être suivie en silence.
 */

import { t } from './i18n'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** Levée quand une passerelle (Cloudflare Access) redirige vers sa page de connexion. */
export class GatewayAuthError extends ApiError {
  constructor() {
    super(0, t('Session Cloudflare expirée, reconnecte-toi.', 'Cloudflare session expired, sign in again.'))
    this.name = 'GatewayAuthError'
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const CSRF_COOKIES = ['__Host-musix_csrf', 'musix_csrf']

export function readCsrfCookie(cookieString: string = document.cookie): string | null {
  for (const part of cookieString.split(';')) {
    const [rawName, ...rest] = part.trim().split('=')
    if (rawName !== undefined && CSRF_COOKIES.includes(rawName)) {
      return decodeURIComponent(rest.join('='))
    }
  }
  return null
}

// Une seule demande de jeton à la fois : deux requêtes simultanées sans cookie en obtenaient
// chacune un, le second écrasait le premier et la première requête était refusée (403).
let csrfRequest: Promise<string> | null = null

async function ensureCsrfToken(): Promise<string> {
  const existing = readCsrfCookie()
  if (existing) return existing
  csrfRequest ??= request<{ csrf_token: string }>('/api/auth/csrf')
    .then((data) => readCsrfCookie() ?? data.csrf_token)
    .finally(() => {
      csrfRequest = null
    })
  return csrfRequest
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown }
    if (typeof body.detail === 'string') return body.detail
  } catch {
    // corps non JSON : on retombe sur le statut
  }
  return t(`Erreur ${response.status}`, `Error ${response.status}`)
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase()
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (init.body !== undefined && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }
  if (!SAFE_METHODS.has(method)) {
    headers.set('X-CSRF-Token', await ensureCsrfToken())
  }

  const response = await fetch(path, {
    ...init,
    method,
    headers,
    credentials: 'same-origin',
    redirect: 'manual',
  })

  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    throw new GatewayAuthError()
  }
  if (!response.ok) {
    throw new ApiError(response.status, await errorMessage(response))
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body === undefined ? null : JSON.stringify(body) }),
}
