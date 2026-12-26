/**
 * Frontend entry point: loads the bundled fonts, global styles and i18n, then
 * mounts the React tree.
 */
import { installBodyOverlayAttributes } from './lib/overlay-interaction/body-overlay-attributes'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { Part } from './components/Part'
import { ExtraWindow } from './features/windows/ExtraWindow'
import { WindowControls } from './features/shell/WindowControls'
import './i18n'
import './index.css'
import { applyAppIcon } from './lib/appIcon'
import { applyChatAppearance } from './lib/chat-appearance'
import { applyTheme, onThemeChange } from './lib/theme'
import { applyZoom, installZoomKeys } from './lib/zoom'
import { startKeys } from './lib/keyboard/shortcuts'
import { policyRead, tellBrokenPolicy } from './lib/policy'
import { toastError } from './lib/toast'
import { blockNativeMenu } from './lib/nativeMenu'
import { isMac } from './lib/platform'
import { followSettings } from './lib/followSettings'
import { isMain } from './lib/windowLabel'

// Before the first render, so a light theme doesn't flash dark.
applyTheme()
applyZoom()
applyAppIcon()
// Contrast differs between the themes, so the chat's look follows the theme.
applyChatAppearance()
onThemeChange(applyChatAppearance)
installZoomKeys()
startKeys(toastError)
void policyRead().then(() => isMain && tellBrokenPolicy())
blockNativeMenu()
followSettings()
// Windows and Linux draw their own window buttons: `--wc` makes room for them.
if (!isMac) {
  document.documentElement.classList.add('custom-frame')
}

// Toasts and CSS watch a body attribute for an open modal instead of a costly body:has() rule.
installBodyOverlayAttributes()
ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Part whole>{isMain ? <App /> : <ExtraWindow />}</Part>
    <WindowControls />
  </React.StrictMode>
)
