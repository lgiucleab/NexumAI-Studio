/** Tests for the account a new chat starts with (UI audit, finding 3). */
import { expect, test } from 'vitest'
import { account, session } from '../features/panes/testing'
import { draftAccount, initialState } from './app'

const zen = { ...account, id: 'a2', name: 'Zen', client: 'codex' as const }
/** The state with two accounts, whose chats and choice are `over`. */
const state = (over: object = {}) => ({ ...initialState, accounts: [account, zen], ...over })
/** The id a new chat of `p1` starts with. */
const picked = (over?: object) => draftAccount(state(over), 'p1')?.id

test('the only account is chosen by itself; with several and no chats, none is', () => {
  expect(picked({ accounts: [zen] })).toBe('a2')
  expect(picked()).toBeUndefined()
})

test('the last account used in the project comes first, then the last one used anywhere', () => {
  const elsewhere = [session('o', { projectId: 'p2', accountId: 'a2', lastActivityAt: 9 })]
  expect(picked({ sessions: { p2: elsewhere } })).toBe('a2')
  const here = [
    session('s1', { accountId: 'a1', createdAt: 1, lastActivityAt: 5 }),
    session('s2', { accountId: 'a2', createdAt: 4 })
  ]
  expect(picked({ sessions: { p1: here, p2: elsewhere } })).toBe('a1')
})

test("chats of another device, a host or a removed account don't choose", () => {
  const chats = [
    session('s1', { accountId: 'a2', createdAt: 9, originDevice: 'other' }),
    session('s2', { accountId: 'gone', createdAt: 8 }),
    session('s3', { accountId: 'far', createdAt: 7 }),
    session('s4', { accountId: 'a1', createdAt: 1 })
  ]
  const hostAccounts = [{ ...account, id: 'far', configDir: 'ssh://h1/x' }]
  expect(picked({ sessions: { p1: chats }, hostAccounts })).toBe('a1')
})

test('the account picked in the draft wins, unless it is gone', () => {
  const sessions = { p1: [session('s1')] }
  const draft = { ...initialState.draft, accountId: 'a2' }
  expect(picked({ sessions, draft })).toBe('a2')
  expect(picked({ sessions, draft: { ...draft, accountId: 'gone' } })).toBe('a1')
})

test("the project's usual account comes before the last one used, unless it is gone", () => {
  const sessions = { p1: [session('s1')] }
  expect(picked({ sessions, projectPrefs: { p1: { account: 'a2' } } })).toBe('a2')
  expect(picked({ sessions, projectPrefs: { p1: { account: 'gone' } } })).toBe('a1')
  const draft = { ...initialState.draft, accountId: 'a1' }
  expect(picked({ sessions, draft, projectPrefs: { p1: { account: 'a2' } } })).toBe('a1')
})
