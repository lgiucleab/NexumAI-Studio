/** Tests for the getting-started checklist's steps: each is detected from what the app knows. */
import { expect, test } from 'vitest'
import { checklistSteps, type ChecklistInput } from './checklist'

const none: ChecklistInput = { signedIn: false, projects: 0, chats: 0, notified: false }
const done = (input: ChecklistInput) =>
  checklistSteps(input)
    .filter((s) => s.done)
    .map((s) => s.id)

test('there are four steps, in the order they are done', () => {
  expect(checklistSteps(none).map((s) => s.id)).toEqual([
    'signIn',
    'project',
    'chat',
    'notifications'
  ])
})

test('each step is done when the app shows it happened', () => {
  expect(done(none)).toEqual([])
  expect(done({ ...none, projects: 1, chats: 1 })).toEqual(['project', 'chat'])
  expect(done({ signedIn: true, projects: 1, chats: 2, notified: true })).toHaveLength(4)
})
