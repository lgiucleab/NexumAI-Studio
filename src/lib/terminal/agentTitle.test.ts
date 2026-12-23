/** Tests for what an agent's window title says it is doing. */
import { expect, test } from 'vitest'
import { titleStatus } from './agentTitle'

test.each([
  ['✳ Fix the login bug', 'idle'],
  ['⠂ Fix the login bug', 'working'],
  ['◐ Fix the login bug', 'working'],
  ['✦  Working (app)', 'working'],
  ['✋  Action Required (app)', 'permission'],
  ['◇  Ready (app)', 'idle'],
  ['codex - waiting', 'permission'],
  ['codex working', 'working'],
  ['codex', 'idle'],
  ['~/work/codex-running', null],
  ['zsh', null],
  ['', null]
])('%s is %s', (title, status) => {
  expect(titleStatus(title)).toBe(status)
})
