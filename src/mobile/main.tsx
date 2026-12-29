/**
 * Phone app entry: reads the pairing key from the URL fragment (then removes
 * it from the address bar and history, so it isn't left on screen or shared
 * by accident), or the one stored on a previous visit, follows the phone's
 * light or dark setting, and mounts the app.
 */
import React, { useMemo, useState } from 'react'
import ReactDOM from 'react-dom/client'
import '../i18n'
import './mobile.css'
import { App } from './App'
import { browserRaw, openKeep } from './keep'
import { relayConnector } from './link'
import { keyFromFragment, keyFromLink, type Relay } from './relay'

// The phone has no Settings page: the theme follows the system, live.
const light = window.matchMedia('(prefers-color-scheme: light)')
const applyScheme = () =>
  (document.documentElement.dataset.theme = light.matches ? 'light' : 'dark')
applyScheme()
light.addEventListener('change', applyScheme)

/** A pairing with what is kept for it; a private window may keep nothing. */
const paired = async (relay: Relay | null) =>
  relay && {
    relay,
    keep: await browserRaw()
      .then((raw) => openKeep(relay, raw))
      .catch(() => null)
  }

const first = await paired(await keyFromFragment(location.hash))
// An alert that was tapped names its chat.
const chat = /^#chat=([0-9a-f-]{36})$/.exec(location.hash)?.[1]
if (location.hash) {
  history.replaceState(null, '', location.pathname)
}

/** The app with the pairing it has now; a pasted link replaces it. */
function Root() {
  const [now, setNow] = useState(first)
  const connect = useMemo(() => now && relayConnector(now.relay), [now])
  const pair = async (link: string) => {
    const next = await paired(await keyFromLink(link))
    if (next) {
      setNow(next)
    }
    return next !== null
  }
  return (
    <App connect={connect} keep={now?.keep} number={now?.relay.number} onPair={pair} chat={chat} />
  )
}

void navigator.serviceWorker?.register('sw.js')

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
)
