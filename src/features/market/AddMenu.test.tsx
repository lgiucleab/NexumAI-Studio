/** Tests for the connector actions: adding goes through the CLI in the terminal. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

const calls: Record<string, unknown[][]> = {}
vi.mock('../../lib/api', () => ({
  marketTerminal: async (...args: unknown[]) => void (calls.marketTerminal ??= []).push(args),
  marketRun: async (...args: unknown[]) => void (calls.marketRun ??= []).push(args)
}))
vi.mock('../../components/Terminal', async () => {
  const { useEffect } = await import('react')
  return {
    Terminal: ({ open }: { open: (c: number, r: number, ch: unknown) => Promise<string> }) => {
      useEffect(() => void open(80, 24, {}), [open])
      return null
    }
  }
})

await import('../../i18n')
const { AddMenu } = await import('./AddMenu')

test('add connector opens the terminal and runs nothing itself', async () => {
  const account = {
    id: 'c1',
    client: 'claude' as const,
    name: 'Work',
    color: '#d97757',
    configDir: null,
    icon: null,
    createdAt: 1
  }
  render(<AddMenu account={account} onSource={() => {}} onDone={() => {}} />)
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Add connector' }))
  expect(screen.getByText(/keys and secrets stay in the CLI/)).toBeInTheDocument()
  await vi.waitFor(() => expect(calls.marketTerminal).toHaveLength(1))
  expect(calls.marketTerminal[0].slice(0, 2)).toEqual(['c1', { kind: 'addConnector' }])
  expect(calls.marketRun).toBeUndefined()
})
