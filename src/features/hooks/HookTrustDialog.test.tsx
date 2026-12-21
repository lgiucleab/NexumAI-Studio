/** The approval prompt before a repo file's script runs. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import { useHooks } from '../../stores/hooks'
import { HookTrustDialog } from './HookTrustDialog'

const resolve = vi.fn()
beforeEach(() => resolve.mockClear())

/** Opens the prompt for `kind`, `changed` as given. */
function ask(kind: 'setup' | 'archive', changed = false) {
  useHooks.setState({
    trust: {
      kind,
      project: 'demo-app',
      fileName: 'nexum.yaml',
      script: 'bun install\ncp .env.example .env',
      changed,
      resolve
    }
  })
  render(<HookTrustDialog />)
}

test('shows the commands and answers Run once', async () => {
  ask('setup')
  expect(
    screen.getByRole('heading', {
      name: en.hooks.trust.setupTitle.replace('{{project}}', 'demo-app')
    })
  ).toBeInTheDocument()
  expect(screen.getByText(/cp \.env\.example \.env/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.hooks.trust.once }))
  expect(resolve).toHaveBeenCalledWith('once')
  expect(useHooks.getState().trust).toBeNull()
})

test("a changed archive script says so; Don't run and Always trust answer", async () => {
  ask('archive', true)
  expect(
    screen.getByRole('heading', {
      name: en.hooks.trust.archiveChangedTitle.replace('{{project}}', 'demo-app')
    })
  ).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.hooks.trust.skip }))
  expect(resolve).toHaveBeenLastCalledWith('skip')
  ask('archive', true)
  await userEvent.click(screen.getByRole('button', { name: en.hooks.trust.always }))
  expect(resolve).toHaveBeenLastCalledWith('trust')
})
