/**
 * The getting-started checklist (spec 4.6): Setup steps and Milestones, each detected from what
 * the app already knows; nothing is ticked by hand.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useSyncExternalStore } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useApp } from '../../stores/app'
import { usePro } from '../../stores/pro'
import { useSync } from '../../stores/sync'
import { needsSetup, useSetup } from '../../stores/setup'

/** The sidebar row is hidden (the checklist stays in Settings). */
export const HIDDEN_KEY = 'nexum.gettingStartedHidden'
/** A diff was opened in Review once. */
const REVIEWED_KEY = 'nexum.reviewedDiff'

/** What the steps are decided from. */
export type ChecklistInput = {
  /** Some account's CLI answered a status check: it is installed. */
  cliAnswered: boolean
  signedIn: boolean
  projects: number
  chats: number
  worktrees: number
  reviewed: boolean
  pro: boolean
  syncOn: boolean
  /** An account still needs its CLI installed or a sign-in on this device. */
  deviceNeedsSetup: boolean
}

/** A step's id; its copy is `onboarding.steps.<id>`. */
export type StepId =
  | 'cli'
  | 'signIn'
  | 'project'
  | 'sync'
  | 'device'
  | 'chat'
  | 'worktree'
  | 'review'

/** One step, its section and whether it is done. */
export type Step = { id: StepId; section: 'setup' | 'milestones'; done: boolean }

/** The steps in order: Setup, then Milestones. Turn on sync is listed only with Pro; setting up
 * this device only once sync is on (only a joined device has accounts from elsewhere). */
export function checklistSteps(i: ChecklistInput): Step[] {
  const steps: Step[] = [
    { id: 'cli', section: 'setup', done: i.cliAnswered },
    { id: 'signIn', section: 'setup', done: i.signedIn },
    { id: 'project', section: 'setup', done: i.projects > 0 },
    { id: 'sync', section: 'setup', done: i.syncOn },
    { id: 'device', section: 'setup', done: !i.deviceNeedsSetup },
    { id: 'chat', section: 'milestones', done: i.chats > 0 },
    { id: 'worktree', section: 'milestones', done: i.worktrees > 0 },
    { id: 'review', section: 'milestones', done: i.reviewed }
  ]
  return steps.filter((s) => (s.id !== 'sync' || i.pro) && (s.id !== 'device' || i.syncOn))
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

/** Records the Review milestone the first time a diff opens in Review. Call once, at the root. */
export function trackReviewMilestone(): () => void {
  return useApp.subscribe((s) => {
    if (s.screen === 'review' && localStorage.getItem(REVIEWED_KEY) !== '1') {
      setFlag(REVIEWED_KEY)
    }
  })
}

/** The steps, live. */
export function useChecklist(): Step[] {
  const app = useApp(
    useShallow((s) => {
      const statuses = Object.values(s.status)
      const sessions = Object.values(s.sessions).flat()
      return {
        cliAnswered: statuses.some((st) => st !== 'unknown'),
        signedIn: statuses.some((st) => st !== 'unknown' && st.signedIn),
        projects: s.projects.length,
        chats: sessions.length,
        worktrees: sessions.filter((x) => x.worktreePath).length
      }
    })
  )
  const pro = usePro((s) => !!s.plan?.pro)
  const syncOn = useSync((s) => !!s.status?.signedIn && !!s.status.deviceReady)
  const reviewed = useFlag(REVIEWED_KEY)
  const deviceNeedsSetup = useSetup((s) => needsSetup(s.rows))
  return checklistSteps({ ...app, pro, syncOn, reviewed, deviceNeedsSetup })
}
