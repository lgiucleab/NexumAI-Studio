/** Whether agents and terminals go on while the app is closed (Settings → Terminal); on this device. */
import { create } from 'zustand'
import { backgroundSet, type ApiError } from '../api'
import { isWindows } from '../platform'
import { toastError } from '../toast'

const KEY = 'nexum.keepRunning'

/** The choice; on until switched off. Off on Windows, where it was not tried on a real one yet. */
export const useKeepRunning = create<{ on: boolean }>()(() => ({
  on: (localStorage.getItem(KEY) ?? (isWindows ? 'off' : 'on')) === 'on'
}))

/** Changes the choice, for agents and terminals that start from now on. */
export function setKeepRunning(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off')
  useKeepRunning.setState({ on })
  void backgroundSet(on).catch((e: ApiError) => toastError(e))
}
