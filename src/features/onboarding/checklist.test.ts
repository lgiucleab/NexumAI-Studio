/** Tests for the getting-started checklist's steps: each is detected from what the app knows. */
import { expect, test } from 'vitest'
import { checklistSteps, type ChecklistInput } from './checklist'

const none: ChecklistInput = {
  cliAnswered: false,
  signedIn: false,
  projects: 0,
  chats: 0,
  worktrees: 0,
  reviewed: false,
  pro: false,
  syncOn: false,
  deviceNeedsSetup: false
}
const done = (input: ChecklistInput) =>
  checklistSteps(input)
    .filter((s) => s.done)
    .map((s) => s.id)

test('Setup comes first, then Milestones; sync is listed only with Pro', () => {
  expect(checklistSteps(none).map((s) => `${s.section}:${s.id}`)).toEqual([
    'setup:cli',
    'setup:signIn',
    'setup:project',
    'milestones:chat',
    'milestones:worktree',
    'milestones:review'
  ])
  expect(checklistSteps({ ...none, pro: true }).map((s) => s.id)).toContain('sync')
})

test('each step is done when the app shows it happened', () => {
  expect(done(none)).toEqual([])
  expect(
    done({
      cliAnswered: true,
      signedIn: true,
      projects: 1,
      chats: 2,
      worktrees: 1,
      reviewed: true,
      pro: true,
      syncOn: true,
      deviceNeedsSetup: false
    })
  ).toEqual(['cli', 'signIn', 'project', 'sync', 'device', 'chat', 'worktree', 'review'])
  expect(done({ ...none, projects: 1, chats: 1 })).toEqual(['project', 'chat'])
})

test('"Set up this device" is listed once sync is on, done when no account needs anything', () => {
  expect(checklistSteps({ ...none, pro: true }).map((s) => s.id)).not.toContain('device')
  const on = { ...none, pro: true, syncOn: true }
  expect(checklistSteps(on).map((s) => `${s.section}:${s.id}`)).toContain('setup:device')
  expect(done({ ...on, deviceNeedsSetup: true })).toEqual(['sync'])
  expect(done(on)).toEqual(['sync', 'device'])
})
