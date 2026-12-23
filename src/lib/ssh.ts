/**
 * The SSH settings: "Use system SSH" (spec step 2.18), which connects with the user's own `ssh`
 * program instead of the built-in client, and "Reconnect when the app opens" (Phase 4 §6.8.2).
 * They stay on this device (localStorage, not synced): another computer may have no `ssh`.
 */
import { useSyncExternalStore } from 'react'
import { track } from './telemetry'

const STORAGE_KEY = 'nexum.systemSsh'
const RECONNECT_KEY = 'nexum.sshReconnect'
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

/** Whether the hosts in use are connected again when the app opens; on unless turned off. */
export function sshReconnect(): boolean {
  return localStorage.getItem(RECONNECT_KEY) !== 'false'
}

/** Saves the choice and tells the components showing it. */
export function setSshReconnect(on: boolean) {
  localStorage.setItem(RECONNECT_KEY, String(on))
  listeners.forEach((l) => l())
}

/** Calls `fn` at every change; returns the stop. */
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** "Use system SSH", re-rendering when it changes. */
export const useSystemSsh = () => useSyncExternalStore(subscribe, systemSsh)

/** "Reconnect when the app opens", re-rendering when it changes. */
export const useSshReconnect = () => useSyncExternalStore(subscribe, sshReconnect)
