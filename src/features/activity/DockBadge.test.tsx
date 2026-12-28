/** Tests for the Dock badge: the unread chat count, only when the setting is on. */
import { act, render } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Session } from '../../lib/api'

const appSetBadge = vi.fn(async () => {})
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<object>()), appSetBadge }))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const { useApp, initialState } = await import('../../stores/app')
const { loadPrefs, savePrefs } = await import('../notifications/notify')
const { DockBadge, badgeCount } = await import('./DockBadge')

const chat = (id: string, unread: boolean) =>
  ({
    id,
    projectId: 'p1',
    client: 'claude',
    title: id,
    status: 'stopped',
    unread,
    archivedAt: null,
    snoozedUntil: null,
    parentSessionId: null,
    lastActivityAt: 1,
    activityClearedAt: null,
    base: null,
    link: null,
    createdAt: 0
  }) as Session

beforeEach(() => {
  localStorage.clear()
  appSetBadge.mockClear()
  useApp.setState({
    ...initialState,
    sessions: { p1: [chat('a', true), chat('b', true), chat('c', false)] }
  })
})

test('off by default: the badge is cleared, never set', () => {
  expect(loadPrefs().dockBadge).toBe(false)
  render(<DockBadge />)
  expect(appSetBadge).toHaveBeenLastCalledWith(null)
})

test('on: shows the unread chats and follows them', () => {
  savePrefs({ ...loadPrefs(), dockBadge: true })
  render(<DockBadge />)
  expect(appSetBadge).toHaveBeenLastCalledWith(2)
  act(() => useApp.setState({ sessions: { p1: [chat('a', false)] } }))
  expect(appSetBadge).toHaveBeenLastCalledWith(null)
})

test('turning the setting on updates the badge at once', () => {
  render(<DockBadge />)
  act(() => savePrefs({ ...loadPrefs(), dockBadge: true }))
  expect(appSetBadge).toHaveBeenLastCalledWith(2)
})

test('the count stops at 99', () => {
  expect(badgeCount(250)).toBe(99)
  expect(badgeCount(0)).toBeNull()
})
