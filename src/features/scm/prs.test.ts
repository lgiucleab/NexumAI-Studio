/** Tests for archiving a chat once its pull request was merged. */
import { toast } from 'sonner'
import { beforeEach, expect, test, vi } from 'vitest'
import * as api from '../../lib/api'
import { setChatPrefs } from '../../lib/chat-prefs'
import { useApp } from '../../stores/app'
import { useFollowUps } from '../../stores/followUps'
import { session } from '../panes/testing'
import { refreshPrs } from './prs'

vi.mock('sonner', () => ({ toast: vi.fn() }))

const pr = (state: api.PrInfo['state']) => ({ state, runs: [] }) as unknown as api.PrInfo
const updateSession = vi.fn(async () => {})
const chats = (...list: api.Session[]) =>
  useApp.setState({ sessions: { p1: list }, running: {}, updateSession } as never)

beforeEach(() => {
  vi.restoreAllMocks()
  updateSession.mockClear()
  localStorage.clear()
  setChatPrefs({ archiveOnMerge: true })
  useFollowUps.setState({ list: [] })
  vi.spyOn(api, 'scmOpenPrs').mockResolvedValue([])
})

test('a merged one is archived once, with Undo; others stay and are asked about once', async () => {
  const info = vi
    .spyOn(api, 'scmPrInfo')
    .mockImplementation(async (t) =>
      'sessionId' in t && t.sessionId === 'a1' ? pr('merged') : null
    )
  chats(session('a1', { branch: 'one' }), session('a2', { branch: 'two' }), session('a3'))
  await refreshPrs()
  expect(updateSession.mock.calls).toEqual([['a1', { archived: true }]])
  const undo = vi.mocked(toast).mock.calls[0]?.[1]?.action as unknown as { onClick(): void }
  undo.onClick()
  expect(updateSession).toHaveBeenLastCalledWith('a1', { archived: false })
  await refreshPrs()
  expect(updateSession).toHaveBeenCalledTimes(2)
  expect(info).toHaveBeenCalledTimes(2)
})

test('one that works or has messages waiting stays until it is free', async () => {
  vi.spyOn(api, 'scmPrInfo').mockResolvedValue(pr('merged'))
  chats(session('b1', { branch: 'one', status: 'running' }), session('b2', { branch: 'two' }))
  useFollowUps.setState({ list: [{ sessionId: 'b2' }] as never })
  await refreshPrs()
  expect(updateSession).not.toHaveBeenCalled()
  chats(session('b1', { branch: 'one' }), session('b2', { branch: 'two' }))
  await refreshPrs()
  expect(updateSession.mock.calls).toEqual([['b1', { archived: true }]])
})

test('nothing is asked with the switch off, or while the pull request is open', async () => {
  const info = vi.spyOn(api, 'scmPrInfo').mockResolvedValue(pr('merged'))
  chats(session('c1', { branch: 'one' }))
  setChatPrefs({ archiveOnMerge: false })
  await refreshPrs()
  setChatPrefs({ archiveOnMerge: true })
  vi.spyOn(api, 'scmOpenPrs').mockResolvedValue([{ branch: 'one', pr: pr('open') }])
  await refreshPrs()
  expect(info).not.toHaveBeenCalled()
  // Merged since.
  vi.spyOn(api, 'scmOpenPrs').mockResolvedValue([])
  await refreshPrs()
  expect(updateSession).toHaveBeenCalledOnce()
})
