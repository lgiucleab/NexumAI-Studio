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

test("a changed archive script says so; Don't run answers, and the box trusts the project", async () => {
  ask('archive', true)
  expect(
    screen.getByRole('heading', {
      name: en.hooks.trust.archiveChangedTitle.replace('{{project}}', 'demo-app')
    })
  ).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.hooks.trust.skip }))
  expect(resolve).toHaveBeenLastCalledWith('skip')
  ask('archive', true)
  // The box starts empty each time; ticked, the button no longer says "once".
  const box = screen.getByRole('checkbox', {
    name: en.hooks.trust.dontAsk.replace('{{project}}', 'demo-app')
  })
  expect(box).not.toBeChecked()
  await userEvent.click(box)
  expect(screen.queryByRole('button', { name: en.hooks.trust.once })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: en.hooks.trust.run }))
  expect(resolve).toHaveBeenLastCalledWith('trust')
})
