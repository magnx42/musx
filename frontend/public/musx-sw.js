/*
 * Compléments du service worker de musX, importés par celui que génère Workbox.
 *
 * 1. Hors ligne (D-046)
 *    - /media/ (audio, pochettes) : servi depuis le cache « musx-media » s'il y est (playlists
 *      téléchargées par l'app), sinon par le réseau, sans rien stocker au passage. Les demandes
 *      partielles (Range) sont honorées depuis le cache : la lecture sur iOS en dépend.
 *    - quelques lectures de l'API (compte, playlists, plans d'automix, paroles) : réseau d'abord,
 *      copie dans « musx-api », copie servie si le réseau manque. Jamais une réponse redirigée
 *      (Cloudflare Access) ni une erreur : uniquement des 200 de même origine.
 * 2. Notifications (D-040) : affichage et clic.
 */
const MEDIA_CACHE = 'musx-media'
const API_CACHE = 'musx-api'
const API_OFFLINE = [
  /^\/api\/auth\/me$/,
  /^\/api\/playlists$/,
  /^\/api\/playlists\/\d+$/,
  /^\/api\/mix\/plan$/,
  /^\/api\/tracks\/\d+\/lyrics$/,
  /^\/api\/player\/state$/,
]

async function fromMediaCache(request) {
  const cache = await caches.open(MEDIA_CACHE)
  const cached = await cache.match(request.url, { ignoreSearch: true, ignoreVary: true })
  if (!cached) return fetch(request)
  const range = request.headers.get('range')
  if (!range) return cached
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
  const blob = await cached.blob()
  const size = blob.size
  if (!match) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  let start = match[1] === '' ? NaN : Number(match[1])
  let end = match[2] === '' ? NaN : Number(match[2])
  if (Number.isNaN(start)) {
    // « bytes=-N » : les N derniers octets
    start = Math.max(0, size - end)
    end = size - 1
  } else if (Number.isNaN(end) || end >= size) {
    end = size - 1
  }
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': cached.headers.get('Content-Type') || 'audio/mp4',
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
    },
  })
}

async function networkFirstApi(request) {
  const cache = await caches.open(API_CACHE)
  try {
    const response = await fetch(request)
    if (response.status === 200 && response.type === 'basic' && !response.redirected) {
      await cache.put(request.url, response.clone())
    }
    return response
  } catch (error) {
    const cached = await cache.match(request.url)
    if (cached) return cached
    throw error
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/media/')) {
    event.respondWith(fromMediaCache(request))
  } else if (API_OFFLINE.some((re) => re.test(url.pathname))) {
    event.respondWith(networkFirstApi(request))
  }
})

// --- Notifications ---------------------------------------------------------------------
self.addEventListener('push', (event) => {
  let data = { title: 'musX', body: '', url: '/' }
  try {
    data = { ...data, ...event.data.json() }
  } catch {
    /* charge utile absente ou illisible : notification générique */
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: data.url },
      tag: `${data.title}:${data.body}`,
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(url).catch(() => undefined)
          return client.focus()
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})
