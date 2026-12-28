/**
 * The keep-awake choice (Orca's `computerAwakeMode` and `keepScreenOn`),
 * kept per device in localStorage and sent to the backend at start and on
 * every change; `active` is the backend's word on whether it holds it now.
 */
import { create } from 'zustand'
import { z } from 'zod'
import { keepAwakeSet, type AwakeMode, type AwakeStatus } from '../../lib/api'
import { listenTo } from '../../lib/ipc'
import { awakeStatusSchema } from '../../lib/bindings.zod'

const KEY = 'nexum.keepAwake'

/** The choice and whether the computer is being kept awake right now. */
export type Awake = { mode: AwakeMode; screen: boolean; active: boolean }

/** The saved choice (while an agent works, screen off, by default), not yet active. */
export function loadAwake(): Awake {
  try {
    const saved = z
      .object({ mode: z.enum(['on', 'agent', 'off']), screen: z.boolean() })
      .parse(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
    return { ...saved, active: false }
  } catch {
    return { mode: 'agent', screen: false, active: false }
  }
}

/** The keep-awake store. */
export const useAwake = create<Awake>()(() => loadAwake())

/** Takes the backend's status. */
const apply = (s: AwakeStatus) => useAwake.setState({ active: s.active })

/** Saves and sends a new choice. */
export async function setAwake(p: Partial<Omit<Awake, 'active'>>): Promise<void> {
  useAwake.setState(p)
  const { mode, screen } = useAwake.getState()
  localStorage.setItem(KEY, JSON.stringify({ mode, screen }))
  // Best effort, like the helper itself: a failed send leaves it shown as inactive.
  const status = await keepAwakeSet(mode, screen).catch(() => null)
  if (status) {
    apply(status)
  }
}

/** Sends the saved choice to the backend and follows its status; returns the unlisten. */
export function startAwake(): () => void {
  void setAwake({})
  const off = listenTo('keep-awake://changed', awakeStatusSchema, apply)
  return () => void off.then((f) => f())
}
