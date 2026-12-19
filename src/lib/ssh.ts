/**
 * The "Use system SSH" setting (spec step 2.18): connect to SSH hosts with the user's own `ssh`
 * program instead of the built-in client. It stays on this device (localStorage, not synced):
 * another computer may have no `ssh`.
 */
import { useSyncExternalStore } from 'react'
import { track } from './telemetry'

const STORAGE_KEY = 'nexum.systemSsh'
const listeners = new Set<() => void>()

/** Whether the user turned on the system `ssh`; off unless they did. */
export function systemSsh(): boolean {
  return localStorage.getItem(STORAGE_KEY) === 'true'
}

/** Saves the choice and tells the components showing it. */
export function setSystemSsh(on: boolean) {
  localStorage.setItem(STORAGE_KEY, String(on))
  listeners.forEach((l) => l())
  track({ event: 'setting_changed', properties: { setting: 'use_system_ssh', value: on } })
}

/** The setting, re-rendering when it changes. */
export function useSystemSsh(): boolean {
  return useSyncExternalStore((fn) => {
    listeners.add(fn)
    return () => void listeners.delete(fn)
  }, systemSsh)
}
