/**
 * A change of theme, language or chat look in one of Nexum's windows shows in the others at once
 * (they share this device's storage, which tells every window but the one that wrote).
 * shortcut: other settings are read when a window opens, until one needs to follow too
 */
import { languageChoice, setLanguage } from '../i18n'
import { applyChatAppearance } from './chat-appearance'
import { applyTheme } from './theme'

/** Starts following. */
export function followSettings() {
  window.addEventListener('storage', (e) => {
    if (e.key === 'nexum.theme') {
      applyTheme()
    } else if (e.key === 'nexum.language') {
      void setLanguage(languageChoice())
    } else if (e.key?.startsWith('nexum.chatAppearance')) {
      applyChatAppearance()
    }
  })
}
