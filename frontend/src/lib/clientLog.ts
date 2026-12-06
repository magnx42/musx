/**
 * Remonte au journal du serveur ce qui se passe dans l'app (D-035) : erreurs JavaScript,
 * erreurs du moteur audio, messages d'erreur affichés, transitions d'automix. Sur un iPhone,
 * c'est la seule façon de voir une erreur sans brancher le téléphone à un Mac.
 * Ne bloque jamais l'app : envoi en `keepalive`, échecs ignorés, pas de boucle (pas de log
 * d'une erreur de log).
 */
import { request } from './api'

type Level = 'error' | 'warning' | 'info'

/** Messages en attente : envoyés un par un, dans l'ordre ; au-delà, les plus anciens tombent. */
const MAX_QUEUED = 30
const queue: string[] = []
let sending = false

export function reportToServer(
  level: Level,
  message: string,
  context: Record<string, unknown> = {},
  stack?: string,
) {
  queue.push(
    JSON.stringify({
      level,
      message: message.slice(0, 2000),
      context: { ...context, at: new Date().toISOString() },
      stack: stack?.slice(0, 8000),
      page: location.pathname,
      agent: navigator.userAgent.slice(0, 300),
    }),
  )
  if (queue.length > MAX_QUEUED) queue.shift()
  flush()
}

function flush() {
  if (sending) return
  const body = queue.shift()
  if (body === undefined) return
  sending = true
  void request('/api/client-log', { method: 'POST', keepalive: true, body })
    .catch(() => undefined)
    .finally(() => {
      sending = false
      flush()
    })
}

/** Plantages JavaScript et promesses rejetées non gérées. */
export function installErrorReporting() {
  window.addEventListener('error', (event) => {
    reportToServer(
      'error',
      event.message || 'erreur JavaScript',
      {
        source: event.filename,
        line: event.lineno,
      },
      event.error instanceof Error ? event.error.stack : undefined,
    )
  })
  window.addEventListener('unhandledrejection', (event) => {
    const reason: unknown = event.reason
    reportToServer(
      'error',
      reason instanceof Error ? reason.message : String(reason),
      { kind: 'promesse rejetée' },
      reason instanceof Error ? reason.stack : undefined,
    )
  })
}
