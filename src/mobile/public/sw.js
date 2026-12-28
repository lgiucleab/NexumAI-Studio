/*
 * The phone page's service worker: shows the alerts the computer sends (sealed until they reach
 * this phone's browser), opens the chat of one that is tapped, and keeps the page's own files so
 * it opens without a network. Served as it is, not built.
 */
const PAGE = self.registration.scope
const FILES = `${PAGE}assets/`

/** Keeps the page `html` and drops the files of the one before. */
async function keepPage(html) {
  await caches.delete('page')
  const cache = await caches.open('page')
  await cache.put(PAGE, new Response(html, { headers: { 'content-type': 'text/html' } }))
  return cache
}

self.addEventListener('install', (e) => {
  self.skipWaiting()
  const keep = async () => {
    const html = await (await fetch(PAGE)).text()
    const cache = await keepPage(html)
    // The first visit loaded these before there was a worker to keep them.
    await cache.addAll([...new Set(html.match(/\/m\/assets\/[\w.-]+/g))])
  }
  e.waitUntil(keep())
})

/** The page from the network, or the kept one without it. */
async function page(request) {
  const cache = await caches.open('page')
  const kept = await cache.match(PAGE)
  try {
    const res = await fetch(request)
    if (res.ok) {
      const html = await res.clone().text()
      if (html !== (await kept?.clone().text())) {
        await keepPage(html)
      }
    }
    return res
  } catch (e) {
    if (kept) {
      return kept
    }
    throw e
  }
}

/** One of the page's files. Their names change with what is in them, so a kept one is right. */
async function file(request) {
  const cache = await caches.open('page')
  const kept = await cache.match(request)
  if (kept) {
    return kept
  }
  const res = await fetch(request)
  if (res.ok) {
    await cache.put(request, res.clone())
  }
  return res
}

self.addEventListener('fetch', (e) => {
  const { url, mode } = e.request
  if (mode === 'navigate') {
    e.respondWith(page(e.request))
  } else if (url.startsWith(FILES)) {
    e.respondWith(file(e.request))
  }
})

self.addEventListener('push', (e) => {
  const { id, title, body } = e.data.json()
  // One per chat: a newer alert takes the place of the last one, and still makes itself heard.
  const options = { body, tag: id, renotify: true, data: id, icon: 'icon.png' }
  e.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const chat = e.notification.data
  const open = async () => {
    const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!page) {
      return self.clients.openWindow(`${self.registration.scope}#chat=${chat}`)
    }
    page.postMessage({ chat })
    return page.focus()
  }
  e.waitUntil(open())
})
