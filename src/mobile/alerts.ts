/**
 * Asks this phone's browser for alerts. The browser gives an address of its own push service and
 * two keys; only the paired computer gets them, sealed like every message.
 */

/** Where the alerts go, as the browser gives it. */
export type PushTarget = { endpoint: string; p256dh: string; auth: string }
/** Why there are none: a page outside the Home Screen (iPhone), or the user said no. */
export type NoAlerts = 'alertsHome' | 'alertsBlocked'

/** Asks for alerts signed with the computer's `key`. Has to run from a tap the first time. */
export async function askAlerts(key: string): Promise<PushTarget | NoAlerts> {
  if (!('PushManager' in window) || !('Notification' in window)) {
    return 'alertsHome'
  }
  if ((await Notification.requestPermission()) !== 'granted') {
    return 'alertsBlocked'
  }
  const { pushManager } = await navigator.serviceWorker.ready
  const options = { userVisibleOnly: true, applicationServerKey: key }
  const sub = await pushManager.subscribe(options).catch(async () => {
    // Still signed up with the key of another computer.
    await (await pushManager.getSubscription())?.unsubscribe()
    return pushManager.subscribe(options)
  })
  const { endpoint = '', keys } = sub.toJSON()
  return { endpoint, p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' }
}
