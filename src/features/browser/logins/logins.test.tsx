/** Tests for saved logins in a Browser tab: the key, filling one, and the offer to save. */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import '../../../i18n'
import en from '../../../i18n/en.json'
import type { BrowserLogin, Filled, LoginAnswer, LoginOffer } from '../../../lib/api'

const did: unknown[][] = []
let filled: Filled = 'all'
let failing = false
let say: (e: { payload: LoginOffer }) => void = () => {}
const login = (over: Partial<BrowserLogin>): BrowserLogin => ({
  id: 'l1',
  profile: 'default',
  origin: 'https://github.com',
  username: 'lucia',
  ...over
})
const saved = [
  login({}),
  login({ id: 'l2', username: 'lucia-work' }),
  login({ id: 'l3', username: 'other', profile: 'w1' }),
  login({ id: 'l4', username: 'port', origin: 'https://github.com:8443' })
]
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: typeof say) => {
    if (name === 'browser://login') {
      say = fn
    }
    return () => {}
  }
}))
vi.mock('../../../lib/api', async (real) => ({
  ...(await real<object>()),
  browserLogins: async () => saved,
  browserLoginFill: async (tab: string, id: string) => {
    did.push(['fill', tab, id])
    return filled
  },
  browserLoginOffered: async (tab: string) => `password of ${tab}`,
  browserLoginAnswer: async (tab: string, answer: LoginAnswer) => {
    did.push(['answer', tab, answer])
    if (failing) {
      throw { code: 'browser.login_name', message: '' }
    }
  }
}))
const toast = vi.fn()
vi.mock('sonner', () => ({ toast: { info: (text: string) => toast(text), error: toast } }))
const { LoginKey, LoginRow } = await import('./LoginRow')
const { SaveLogin } = await import('./SaveLogin')
const { forgetOffers, loadLogins, useLogins, watchLogins } = await import('./store')
const { TooltipProvider } = await import('../../../components/ui/tooltip')
const { useProfiles } = await import('../profiles')
const { useApp, initialState } = await import('../../../stores/app')
const T = en.browser.login

const offer: LoginOffer = {
  origin: 'https://github.com',
  username: 'lucia',
  profile: 'w1',
  update: false,
  project: 'p1',
  tab: 'b1'
}
/** Sends an offer to save. */
const offered = (over: Partial<LoginOffer> = {}) =>
  act(() => say({ payload: { ...offer, ...over } }))
let stop = () => {}

beforeEach(async () => {
  did.length = 0
  toast.mockReset()
  filled = 'all'
  failing = false
  useApp.setState(initialState)
  useProfiles.setState({
    list: [
      { id: 'default', name: '', imported: null },
      { id: 'w1', name: 'Work', imported: null }
    ]
  })
  stop = watchLogins()
  await loadLogins()
})
afterEach(() => {
  cleanup()
  stop()
  useLogins.setState({ list: [], offers: {} })
})

/** The key for a page. */
const key = (url: string, profile = 'default') => {
  cleanup()
  render(
    <TooltipProvider>
      <LoginKey url={url} profile={profile} on={false} onToggle={() => did.push(['toggle'])} />
    </TooltipProvider>
  )
  return screen.queryByRole('button', { name: T.title })
}

test('the key shows only on the exact site and profile a login was saved for', async () => {
  expect(key('https://github.com/login')).toBeInTheDocument()
  expect(key('https://github.com:8443/')).toBeInTheDocument()
  for (const other of ['http://github.com/', 'https://gist.github.com/', 'https://github.com:1/']) {
    expect(key(other)).toBeNull()
  }
  expect(key('https://github.com:8443/', 'w1')).toBeNull()
  await userEvent.click(key('https://github.com/', 'w1')!)
  expect(did).toEqual([['toggle']])
})

test('a login fills when it is picked, and the row says what is left to do', async () => {
  const done = vi.fn()
  render(<LoginRow tab="b1" url="https://github.com/login" profile="default" onDone={done} />)
  expect(screen.queryByRole('button', { name: 'other' })).toBeNull()
  expect(did).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'lucia-work' }))
  expect(did).toEqual([['fill', 'b1', 'l2']])
  await waitFor(() => expect(done).toHaveBeenCalledTimes(1))
  expect(toast).not.toHaveBeenCalled()
  filled = 'username'
  await userEvent.click(screen.getByRole('button', { name: 'lucia' }))
  await waitFor(() => expect(toast).toHaveBeenCalledWith(T.nameOnly))
  filled = 'none'
  await userEvent.click(screen.getByRole('button', { name: 'lucia' }))
  await waitFor(() => expect(toast).toHaveBeenCalledWith(T.none))
})

test('an offer names the site and profile, shows the password on request, and saves', async () => {
  render(<SaveLogin tab="b1" />)
  offered({ tab: 'b2' })
  expect(screen.queryByRole('dialog')).toBeNull()
  offered()
  const dialog = screen.getByRole('dialog', { name: T.save })
  expect(dialog).toHaveTextContent('github.com')
  expect(dialog).toHaveTextContent('Work')
  expect(dialog).not.toHaveTextContent('password of b1')
  await userEvent.click(screen.getByRole('button', { name: T.reveal }))
  expect(await screen.findByDisplayValue('password of b1')).toBeInTheDocument()
  const name = screen.getByRole('textbox', { name: T.username })
  await userEvent.clear(name)
  await userEvent.type(name, 'lu')
  await userEvent.click(screen.getByRole('button', { name: en.common.save }))
  expect(did).toEqual([['answer', 'b1', { kind: 'save', username: 'lu' }]])
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

test('never, not now and closing are answered too, and a failed save can be tried again', async () => {
  render(<SaveLogin tab="b1" />)
  offered({ update: true })
  expect(screen.getByRole('dialog', { name: T.update })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: T.never }))
  offered()
  await userEvent.click(screen.getByRole('button', { name: T.notNow }))
  offered()
  await userEvent.keyboard('{Escape}')
  expect(did.map((d) => (d[2] as LoginAnswer).kind)).toEqual(['never', 'notNow', 'notNow'])
  failing = true
  offered()
  await userEvent.click(screen.getByRole('button', { name: en.common.save }))
  await waitFor(() => expect(toast).toHaveBeenCalled())
  expect(screen.getByRole('dialog', { name: T.save })).toBeInTheDocument()
})

test('an offer goes with its tab, and waits while another screen is shown', () => {
  render(<SaveLogin tab="b1" />)
  offered()
  act(() => useApp.setState({ screen: 'plugins' } as never))
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => useApp.setState({ screen: 'work' } as never))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  act(() => forgetOffers(new Set(['b2'])))
  expect(screen.queryByRole('dialog')).toBeNull()
})
