/** Tests for the model button's window: accounts, models with search and stars, and the effort. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import type { Account } from '../../lib/api'
import { useStars } from '../../stores/models'
import { effortStops } from './effort'
import { ModelMenu, type ModelMenuProps } from './ModelMenu'
import { switchTargets } from './switchTargets'

const acc = (id: string, client: Account['client'], name: string): Account => ({
  id,
  client,
  name,
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
})
const accounts = [
  acc('cw', 'claude', 'Work'),
  acc('cp', 'claude', 'Personal'),
  acc('xw', 'codex', 'Work')
]
const signedIn = { signedIn: true, method: null }
const out = { signedIn: false, method: null }

/** Opens the window of a Claude chat on "Claude · Work". */
async function open(extra: Partial<ModelMenuProps> = {}) {
  const p: ModelMenuProps = {
    label: 'Model',
    client: 'claude',
    models: [null, 'claude-opus-5-6', 'claude-sonnet-5-6'],
    more: ['claude-opus-4-8'],
    model: null,
    onModel: vi.fn(),
    stops: effortStops('claude'),
    effort: 'medium',
    onEffortInput: vi.fn(),
    onEffortCommit: vi.fn(),
    targets: switchTargets(accounts, { cw: signedIn, cp: signedIn, xw: out }, 'cw'),
    onSwitch: vi.fn(),
    ...extra
  }
  render(<ModelMenu {...p} />)
  await userEvent.click(screen.getByRole('button', { name: 'Model' }))
  return p
}
/** The models' names, top to bottom. */
const names = () =>
  [...document.querySelectorAll('[data-model]')].map((x) => x.firstElementChild?.textContent)

beforeEach(() => {
  window.innerWidth = 1024
  useStars.setState([], true)
})

test('shows accounts, every model and the effort at once; the default has its real name', async () => {
  await open({ reported: 'claude-opus-5-6' })
  expect(names()).toEqual(['Default (Opus 5.6)', 'Opus 5.6', 'Sonnet 5.6', 'Opus 4.8'])
  expect(screen.getByRole('slider')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Claude · Work/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByRole('button', { name: /Codex · Work/ })).toBeDisabled()
})

test('typing filters, Enter picks the first; a digit picks while nothing is typed', async () => {
  const p = await open()
  await userEvent.keyboard('4.8')
  // The 4 picked: it was typed first.
  expect(p.onModel).toHaveBeenLastCalledWith('claude-opus-4-8')
  await userEvent.click(screen.getByRole('button', { name: 'Model' }))
  await userEvent.keyboard('son')
  expect(names()).toEqual(['Sonnet 5.6'])
  await userEvent.keyboard('{Enter}')
  expect(p.onModel).toHaveBeenLastCalledWith('claude-sonnet-5-6')
  await userEvent.click(screen.getByRole('button', { name: 'Model' }))
  await userEvent.keyboard('nothing')
  expect(screen.getByText('No model with that name')).toBeInTheDocument()
})

test('a model of another account hands the chat to it, and only the pick does', async () => {
  const p = await open()
  await userEvent.click(screen.getByRole('button', { name: /Claude · Personal/ }))
  expect(p.onSwitch).not.toHaveBeenCalled()
  expect(screen.getByText(/hands this chat off/)).toBeInTheDocument()
  expect(screen.queryByRole('slider')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: /^Opus 5\.6/ }))
  expect(p.onSwitch).toHaveBeenCalledWith('cp', 'claude-opus-5-6')
  expect(p.onModel).not.toHaveBeenCalled()
})

test('mid-reply another account can be looked at but not picked', async () => {
  await open({ onSwitch: undefined })
  await userEvent.click(screen.getByRole('button', { name: /Claude · Personal/ }))
  expect(screen.getByRole('button', { name: /^Opus 5\.6/ })).toBeDisabled()
})

test('a starred model comes first in another account too', async () => {
  await open()
  await userEvent.click(screen.getByRole('button', { name: 'Show Opus 4.8 first' }))
  await userEvent.click(screen.getByRole('button', { name: /Claude · Personal/ }))
  expect(names().slice(0, 2)).toEqual(['Default model', 'Opus 4.8'])
})
