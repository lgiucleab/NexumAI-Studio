/**
 * The getting-started checklist (approved UI audit 2): four steps, each detected from what the
 * app already knows; nothing is ticked by hand.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useSyncExternalStore } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useApp } from '../../stores/app'
import { useSetup } from '../../stores/setup'

/** The sidebar row is hidden (the checklist stays in Settings). */
export const HIDDEN_KEY = 'nexum.gettingStartedHidden'
/** Notifications were turned on from the list once. */
const NOTIFIED_KEY = 'nexum.notificationsTried'

/** What the steps are decided from. */
export type ChecklistInput = {
  signedIn: boolean
  projects: number
  chats: number
  notified: boolean
}

/** A step's id; its copy is `onboarding.steps.<id>`. */
export type StepId = 'signIn' | 'project' | 'chat' | 'notifications'

/** One step and whether it is done. */
export type Step = { id: StepId; done: boolean }

/** The steps in order. */
export const checklistSteps = (i: ChecklistInput): Step[] => [
  { id: 'signIn', done: i.signedIn },
  { id: 'project', done: i.projects > 0 },
  { id: 'chat', done: i.chats > 0 },
  { id: 'notifications', done: i.notified }
]

/** Whether some account is signed in, or finished a sign-in its CLI can't report. */
export function useAgentReady(): boolean {
  const known = useApp((s) => Object.values(s.status).some((st) => st !== 'unknown' && st.signedIn))
  const finished = useSetup((s) => s.rows.some((r) => r.state === 'signedIn'))
  return known || finished
}

/** Subscribes to changes of the two localStorage flags (this window and others). */
function subscribeFlags(callback: () => void) {
  window.addEventListener('storage', callback)
  window.addEventListener('nexum-checklist', callback)
  return () => {
    window.removeEventListener('storage', callback)
    window.removeEventListener('nexum-checklist', callback)
  }
}

/** Sets a flag and tells this window's readers. */
function setFlag(key: string) {
  localStorage.setItem(key, '1')
  window.dispatchEvent(new Event('nexum-checklist'))
}

/** Whether a flag is set, as React state. */
function useFlag(key: string): boolean {
  return useSyncExternalStore(subscribeFlags, () => localStorage.getItem(key) === '1')
}

/** Hides the sidebar row for good. */
export function hideChecklistRow(): void {
  setFlag(HIDDEN_KEY)
}

/** Whether the sidebar row is hidden. */
export function useChecklistHidden(): boolean {
  return useFlag(HIDDEN_KEY)
}

/** Records that notifications were turned on. */
export function markNotified(): void {
  setFlag(NOTIFIED_KEY)
}

/** The steps, live. */
export function useChecklist(): Step[] {
  const counts = useApp(
    useShallow((s) => ({
      projects: s.projects.length,
      chats: Object.values(s.sessions).flat().length
    }))
  )
  const signedIn = useAgentReady()
  const notified = useFlag(NOTIFIED_KEY)
  return checklistSteps({ ...counts, signedIn, notified })
}
