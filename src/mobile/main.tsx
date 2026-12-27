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
import { relayConnector } from './link'
import { keyFromFragment, keyFromLink } from './relay'

// The phone has no Settings page: the theme follows the system, live.
const light = window.matchMedia('(prefers-color-scheme: light)')
const applyScheme = () =>
  (document.documentElement.dataset.theme = light.matches ? 'light' : 'dark')
applyScheme()
light.addEventListener('change', applyScheme)

const first = await keyFromFragment(location.hash)
if (location.hash) {
  history.replaceState(null, '', location.pathname)
}

/** The app with the pairing it has now; a pasted link replaces it. */
function Root() {
  const [relay, setRelay] = useState(first)
  const connect = useMemo(() => relay && relayConnector(relay), [relay])
  const pair = async (link: string) => {
    const next = await keyFromLink(link)
    if (next) {
      setRelay(next)
    }
    return next !== null
  }
  return <App connect={connect} number={relay?.number} onPair={pair} />
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
)
