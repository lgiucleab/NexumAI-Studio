/**
 * The Browser engine setting (spec step 2.22): the system's own webview, or
 * Chromium (beta) in builds that include it. It stays on this device
 * (localStorage, not synced): another computer's build may have no Chromium.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { browserEngines, type BrowserEngine } from './api'

const STORAGE_KEY = 'nexum.browserEngine'
const listeners = new Set<() => void>()

/** The user's choice; System unless they picked Chromium. */
export function browserEnginePref(): BrowserEngine {
  return localStorage.getItem(STORAGE_KEY) === 'chromium' ? 'chromium' : 'system'
}

/** Saves the choice and tells the components showing it. */
export function setBrowserEngine(engine: BrowserEngine) {
  localStorage.setItem(STORAGE_KEY, engine)
  listeners.forEach((l) => l())
}

/** The choice, re-rendering when it changes. */
export function useBrowserEnginePref(): BrowserEngine {
  return useSyncExternalStore((fn) => {
    listeners.add(fn)
    return () => void listeners.delete(fn)
  }, browserEnginePref)
}

/** Whether this build has Chromium (asked of the backend each time: one cheap call). */
async function hasChromium(): Promise<boolean> {
  return (await browserEngines().catch(() => [] as BrowserEngine[])).includes('chromium')
}

/** The engine a page opens in: the choice, or System when this build has no Chromium. */
export async function browserEngine(): Promise<BrowserEngine> {
  return browserEnginePref() === 'chromium' && (await hasChromium()) ? 'chromium' : 'system'
}

/** Whether this build has Chromium; false until the backend answers. */
export function useHasChromium(): boolean {
  const [has, setHas] = useState(false)
  useEffect(() => {
    let live = true
    void hasChromium().then((h) => live && setHas(h))
    return () => void (live = false)
  }, [])
  return has
}
