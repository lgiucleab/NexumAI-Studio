/** Tests for the adaptive button and its menu, in Orca's order. */
import { expect, test } from 'vitest'
import type { PrInfo } from '../../lib/api'
import { createPrHint, decide, menuItems, type ScmInput } from './decision'
import { isPushHookFailure } from './rows'

const base: ScmInput = {
  ticked: 0,
  unticked: false,
  remote: true,
  conflicts: false,
  message: false,
  busy: null,
  branch: 'fix',
  upstream: 'origin/fix',
  ahead: 0,
  behind: 0,
  patchEquivalent: false,
  pr: null,
  prLoading: false,
  base: 'main',
  headPushed: false,
  hasCommits: true,
  canWrite: true
}
const at = (p: Partial<ScmInput>) => decide({ ...base, ...p })

test('ticked files: saved and sent together, once there is a text or a chat to write one', () => {
  expect(at({ ticked: 2, message: true })).toEqual({
    kind: 'commitPush',
    disabled: false,
    reason: 'commitPush'
  })
  expect(at({ ticked: 2 })).toMatchObject({ kind: 'commitPush', disabled: false })
  expect(at({ ticked: 2, canWrite: false })).toMatchObject({
    kind: 'commitPush',
    disabled: true,
    reason: 'enterMessage'
  })
  // Its pull request is not known yet: the button's text would change under the pointer.
  expect(at({ ticked: 2, prLoading: true })).toMatchObject({ disabled: true, reason: 'checkingPr' })
})

test('only saved where sending is a step of its own, or cannot be done', () => {
  const saves = { kind: 'commit', disabled: false, reason: 'commitStaged' }
  // The branch everybody shares, commits to get first, a finished pull request, no remote, no branch.
  expect(at({ ticked: 1, branch: 'main' })).toEqual(saves)
  expect(at({ ticked: 1, behind: 1 })).toEqual(saves)
  const merged = { state: 'merged' } as PrInfo
  expect(at({ ticked: 1, pr: merged })).toEqual(saves)
  expect(at({ ticked: 1, upstream: null, remote: false })).toEqual(saves)
  expect(at({ ticked: 1, upstream: null, branch: null })).toEqual(saves)
})

test('conflicts block first; with no file ticked the next step is offered, or it says to tick one', () => {
  expect(at({ ticked: 1, conflicts: true })).toMatchObject({ disabled: true, reason: 'conflicts' })
  expect(at({ unticked: true, ahead: 1 })).toMatchObject({ kind: 'push', disabled: false })
  expect(at({ unticked: true, branch: 'main' })).toMatchObject({
    kind: 'commit',
    disabled: true,
    reason: 'tickFiles'
  })
})

test('nothing to send to: a copy on GitHub is offered once something is saved, and no pull request', () => {
  expect(at({ upstream: null, remote: false })).toMatchObject({
    kind: 'publishRepo',
    disabled: false
  })
  expect(at({ upstream: null, remote: false, hasCommits: false })).toMatchObject({
    kind: 'commit',
    disabled: true,
    reason: 'upToDate'
  })
  expect(createPrHint({ ...base, upstream: null, remote: false })).toBe('upToDate')
})

test('clean tree: Publish, Push, Pull, Sync, Force Push by upstream state', () => {
  expect(at({ upstream: null })).toMatchObject({ kind: 'publish', disabled: false })
  expect(at({ upstream: null, branch: null })).toMatchObject({ disabled: true, reason: 'noBranch' })
  expect(at({ ahead: 2 })).toMatchObject({ kind: 'push', reason: 'pushCount', count: 2 })
  expect(at({ behind: 3 })).toMatchObject({ kind: 'pull', reason: 'pullCount', count: 3 })
  expect(at({ ahead: 2, behind: 3 })).toMatchObject({ kind: 'sync', ahead: 2, behind: 3 })
  expect(at({ ahead: 2, behind: 2, patchEquivalent: true })).toMatchObject({
    kind: 'forcePush',
    count: 2
  })
})

test('pushed and clean: Create PR, unless a PR exists, is loading, or this is the base', () => {
  expect(at({})).toMatchObject({ kind: 'createPr', disabled: false })
  const pr: PrInfo = {
    number: 4,
    url: 'u',
    state: 'open',
    checks: 'none',
    title: '',
    base: 'main',
    runs: []
  }
  expect(at({ pr })).toMatchObject({ kind: 'commit', disabled: true, reason: 'upToDate' })
  expect(at({ prLoading: true })).toMatchObject({ kind: 'commit', disabled: true })
  expect(at({ branch: 'main' })).toMatchObject({
    kind: 'commit',
    disabled: true,
    reason: 'upToDate'
  })
  expect(at({ upstream: null, pr: { ...pr, state: 'merged' } })).toMatchObject({
    disabled: true,
    reason: 'merged'
  })
})

test('a running operation disables the button and names itself', () => {
  expect(at({ busy: 'push', ahead: 2 })).toMatchObject({
    kind: 'push',
    disabled: true,
    reason: 'inProgress'
  })
  expect(at({ busy: 'commit', ticked: 1, message: true })).toMatchObject({
    kind: 'commit',
    disabled: true,
    reason: 'committing'
  })
})

test('the menu lists what can run, minus the primary, with hints on the rest', () => {
  const input = { ...base, ticked: 1, message: true, ahead: 1 }
  const items = menuItems(input, decide(input))
  const ids = items.map((i) => i.id)
  expect(ids).not.toContain('commit')
  // The button's own action isn't repeated.
  expect(ids.slice(0, 2)).toEqual(['commitSync', 'amend'])
  expect(items.find((i) => i.id === 'pull')).toMatchObject({ disabled: true, hint: 'upToDate' })
  expect(items.find((i) => i.id === 'publish')).toMatchObject({ disabled: true, hint: 'published' })
  expect(ids.slice(-2)).toEqual(['forcePush', 'fetch'])
  // Amend needs a commit to amend.
  const fresh = { ...input, hasCommits: false }
  expect(menuItems(fresh, decide(fresh)).find((i) => i.id === 'amend')?.disabled).toBe(true)
})

test('after a rebase, committing goes with a force push instead of asking for a pull', () => {
  const s = { ...base, ticked: 1, message: true, ahead: 2, behind: 2, patchEquivalent: true }
  const rows = menuItems(s, decide(s))
  expect(rows[0]).toEqual({ id: 'commitForcePush', disabled: false })
})

test('Create PR in one click: published or not, but never the base, over conflicts or a pull', () => {
  const hint = (p: Partial<ScmInput>) => createPrHint({ ...base, ticked: 1, ...p })
  expect(hint({})).toBeUndefined()
  expect(hint({ upstream: null })).toBeUndefined()
  expect(hint({ ahead: 2 })).toBeUndefined()
  expect(hint({ branch: 'main' })).toBe('upToDate')
  expect(hint({ conflicts: true })).toBe('conflicts')
  expect(hint({ ahead: 1, behind: 1 })).toBe('pullFirst')
  expect(hint({ ahead: 1, behind: 1, patchEquivalent: true })).toBe('pullFirst')
  // Nobody to write the message.
  expect(hint({ canWrite: false })).toBe('needsMessage')
  expect(hint({ canWrite: false, message: true })).toBeUndefined()
  expect(hint({ canWrite: false, ticked: 0 })).toBeUndefined()
})

test('the menu offers it with details too', () => {
  const ids = menuItems(base, decide(base)).map((i) => i.id)
  expect(ids).not.toContain('createPr')
  expect(ids).toContain('createPrDetails')
  const s = { ...base, ticked: 1 }
  const rows = menuItems(s, decide(s)).filter((i) => i.id.startsWith('createPr'))
  expect(rows).toEqual([
    { id: 'createPr', disabled: false },
    { id: 'createPrDetails', disabled: false }
  ])
})

test('a push refused by a hook is told from one the server refused', () => {
  expect(isPushHookFailure('husky - pre-push script failed (code 1)')).toBe(true)
  expect(isPushHookFailure('eslint: 3 problems\nerror: failed to push some refs')).toBe(true)
  expect(isPushHookFailure('! [rejected] main (fetch first)\nerror: failed to push')).toBe(false)
  expect(isPushHookFailure('pre-receive hook declined')).toBe(false)
  expect(isPushHookFailure('')).toBe(false)
})
