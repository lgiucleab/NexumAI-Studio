/** "Hide personal details" (Settings → Sync and privacy): the choice, kept per device, and its keys. */
import { create } from 'zustand'
import { pressed } from './keyboard/shortcuts'

const KEY = 'nexum.hidePersonal'

/** `round` goes up each time hiding starts, so what was clicked open before is hidden again. */
export const usePrivacy = create<{ hide: boolean; round: number }>()(() => ({
  hide: localStorage.getItem(KEY) === '1',
  round: 0
}))

/** Hides personal details, or shows them. */
export function setHidePersonal(hide: boolean): void {
  localStorage.setItem(KEY, hide ? '1' : '0')
  usePrivacy.setState((s) => ({ hide, round: s.round + 1 }))
}

/** Listens for the shortcut; returns the stop. */
export function startPrivacy(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (pressed('hidePersonal', e)) {
      e.preventDefault()
      setHidePersonal(!usePrivacy.getState().hide)
    }
  }
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}
