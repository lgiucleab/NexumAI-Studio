/** Whether new terminals keep a shell history per project (Settings → Code and terminal); on this device. */
import { create } from 'zustand'

const KEY = 'nexum.shellHistoryPerProject'

/** The choice; on until switched off. */
export const useOwnHistory = create<{ on: boolean }>()(() => ({
  on: localStorage.getItem(KEY) !== 'off'
}))

/** Changes the choice, for terminals opened from now on. */
export function setOwnHistory(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off')
  useOwnHistory.setState({ on })
}
