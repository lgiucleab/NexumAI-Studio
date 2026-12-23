/** Whether agents and terminals go on while the app is closed (Settings → Terminal); on this device. */
import { create } from 'zustand'
import { isWindows } from '../platform'

const KEY = 'nexum.keepRunning'

/** The choice; on until switched off. Off on Windows, where it was not tried on a real one yet. */
export const useKeepRunning = create<{ on: boolean }>()(() => ({
  on: (localStorage.getItem(KEY) ?? (isWindows ? 'off' : 'on')) === 'on'
}))
