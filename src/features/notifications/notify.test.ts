/** Tests for notification settings, the focus rule and the limit dedupe. */
import { toast } from 'sonner'
import { beforeEach, expect, test, vi } from 'vitest'
import * as api from '../../lib/api'
import {
  flip,
  HERE,
  NOTE_KINDS,
  limitsReached,
  loadPrefs,
  savePrefs,
  send,
  shouldNotify
} from './notify'
import * as sounds from './sounds'

vi.mock('../../lib/api', async (real) => ({
  ...(await real<typeof api>()),
  notify: vi.fn(() => Promise.resolve())
}))

beforeEach(() => localStorage.clear())

test('everything starts on, and changes are saved on this device', () => {
  const p = loadPrefs()
  // A finished reply only marks its chat unread, as in Orca; the 80% warning is off too.
  expect(NOTE_KINDS.filter((k) => !p[k])).toEqual(['reply', 'near'])
  expect([p.quietViewed, p.quietInFront]).toEqual([true, false])
  savePrefs({ ...p, terminal: false })
  expect(loadPrefs().terminal).toBe(false)
  expect(loadPrefs().permission).toBe(true)
})

test('a broken saved value falls back to the defaults', () => {
  localStorage.setItem('nexum.notifications', '{not json')
  expect(loadPrefs().permission).toBe(true)
})

test('a kind that is off never notifies; in front, only what is on screen is quiet', () => {
  const p = { ...loadPrefs(), reply: true }
  const heard = (q: typeof p) =>
    (['away', 'here', 'viewing'] as const).map((place) => shouldNotify('reply', q, place))
  expect(heard(p)).toEqual([true, true, false])
  expect(heard({ ...p, quietViewed: false })).toEqual([true, true, true])
  expect(heard({ ...p, quietInFront: true })).toEqual([true, false, false])
  expect(heard({ ...p, reply: false })).toEqual([false, false, false])
})

test('who had turned the old focus rule off still hears about everything', () => {
  localStorage.setItem('nexum.notifications', '{"onlyUnfocused":false}')
  expect(loadPrefs().quietViewed).toBe(false)
  localStorage.setItem('nexum.notifications', '{"onlyUnfocused":true}')
  expect(loadPrefs()).toMatchObject({ quietViewed: true, quietInFront: false })
})

test('in front it shows in the corner, behind other apps as a system notification', async () => {
  vi.mocked(api.notify).mockClear()
  const corner = vi.spyOn(toast, 'message').mockReturnValue(1)
  const tab = { kind: 'session', id: 's1', view: 'chat' } as const
  const front = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  await send('permission', 'Permission needed', 'Fix it', undefined, tab)
  expect(api.notify).not.toHaveBeenCalled()
  expect(corner.mock.calls[0]).toMatchObject([
    'Permission needed',
    { description: 'Fix it', action: { label: 'Open chat' } }
  ])
  await send('permission', 'Permission needed', 'Fix it', undefined, tab, true)
  expect(corner).toHaveBeenCalledTimes(1)
  front.mockReturnValue(false)
  await send('permission', 'Permission needed', 'Fix it', undefined, tab)
  expect(api.notify).toHaveBeenCalledWith('Permission needed', 'Fix it', true, tab)
  corner.mockRestore()
  front.mockRestore()
})

test('a limit is reported once per window, again after it resets', () => {
  const seen = new Set<string>()
  const at100 = {
    five_hour_pct: 100,
    five_hour_resets_at: 'r1',
    seven_day_pct: 40,
    seven_day_resets_at: 'w1'
  }
  expect(limitsReached('a1', at100, seen)).toEqual([
    { window: 'fiveHour', resetsAt: 'r1', pct: 100 }
  ])
  expect(limitsReached('a1', at100, seen)).toEqual([])
  expect(limitsReached('a2', at100, seen)).toHaveLength(1)
  expect(limitsReached('a1', { ...at100, five_hour_resets_at: 'r2' }, seen)).toHaveLength(1)
  expect(limitsReached('a1', { ...at100, five_hour_pct: 99, seven_day_pct: 100 }, seen)).toEqual([
    { window: 'sevenDay', resetsAt: 'w1', pct: 100 }
  ])
})

test('a limit with no reset time reports again after it drops below 100%', () => {
  const seen = new Set<string>()
  const u = (pct: number) => ({
    five_hour_pct: pct,
    five_hour_resets_at: null,
    seven_day_pct: null,
    seven_day_resets_at: null
  })
  expect(limitsReached('a1', u(100), seen)).toHaveLength(1)
  expect(limitsReached('a1', u(100), seen)).toHaveLength(0)
  expect(limitsReached('a1', u(20), seen)).toHaveLength(0)
  expect(limitsReached('a1', u(100), seen)).toHaveLength(1)
})

const HOST = '0198c5a2-7c1e-7000-8000-000000000001'

test('a muted chat or worktree is quiet, and so is a computer that is off', () => {
  const chat = { id: 'c1', worktreePath: '/w/fix' }
  const there = { id: 'c2', worktreePath: `/nexum-ssh/${HOST}/home/me/fix` }
  const heard = (about?: typeof chat) => shouldNotify('reply', loadPrefs(), 'away', about)
  savePrefs({ ...loadPrefs(), reply: true })
  flip('muted', 'c1')
  expect(heard(chat)).toBe(false)
  flip('muted', 'c1')
  expect(heard(chat)).toBe(true)
  // Every chat of the worktree, also one made later.
  flip('muted', '/w/fix')
  expect(heard(chat)).toBe(false)
  expect(heard({ id: 'c9', worktreePath: '/w/fix' })).toBe(false)
  expect(heard(there)).toBe(true)
  flip('quiet', HOST)
  expect(heard(there)).toBe(false)
  expect(heard()).toBe(true)
  flip('quiet', HERE)
  expect(heard()).toBe(false)
})

test('the system sounds when it should, or when a file cannot', async () => {
  savePrefs({
    ...loadPrefs(),
    reply: true,
    sounds: { reply: 'chime', failure: 'file:/gone.mp3', queued: 'none' }
  })
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const play = vi
    .spyOn(sounds, 'play')
    .mockImplementation((s) => (s.startsWith('file:') ? Promise.reject(s) : Promise.resolve()))
  for (const kind of ['reply', 'failure', 'queued', 'terminal'] as const) {
    await send(kind, kind, '')
  }
  expect(vi.mocked(api.notify).mock.calls.map(([t, , system]) => [t, system])).toEqual([
    ['reply', false],
    ['failure', true],
    ['queued', false],
    ['terminal', true]
  ])
  expect(play).toHaveBeenCalledWith('chime', 0.7)
  play.mockRestore()
})

test('a sound made here is a WAV file that is not silent', () => {
  const view = new DataView(sounds.wav([[0, 0.1, 440]]))
  expect(view.byteLength).toBe(44 + 2205 * 2)
  expect(view.getUint32(40, true)).toBe(2205 * 2)
  const samples = Array.from({ length: 2205 }, (_, i) => view.getInt16(44 + i * 2, true))
  expect(Math.max(...samples)).toBeGreaterThan(8000)
})
