/*
 * The phone page's service worker: shows the alerts the computer sends (sealed until they reach
 * this phone's browser) and opens the chat of one that is tapped. Served as it is, not built.
 */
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
