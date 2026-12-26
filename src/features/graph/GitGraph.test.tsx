/** Tests for the Git graph tab: the commits, one's details, and acting from it. */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { TooltipProvider } from '../../components/ui/tooltip'
import en from '../../i18n/en.json'
import '../../i18n'
import type { Graph } from '../../lib/api'
import { useApp } from '../../stores/app'
import { GitGraph } from './GitGraph'

const api = vi.hoisted(() => ({ graphLog: vi.fn(), graphDetails: vi.fn(), graphAct: vi.fn() }))
vi.mock('../../lib/api', async (original) => ({ ...(await original<object>()), ...api }))

const target = { projectId: 'p1' }
const graph: Graph = {
  head: 'aaaaaaaaaa',
  more: true,
  commits: [
    {
      id: 'aaaaaaaaaa',
      parents: ['bbbbbbbbbb'],
      refs: [{ name: 'main', kind: 'current' }],
      author: 'Ana',
      at: Date.now() - 3_600_000,
      subject: 'Update the readme'
    },
    {
      id: 'bbbbbbbbbb',
      parents: [],
      refs: [{ name: 'side', kind: 'branch' }],
      author: 'Ana',
      at: 0,
      subject: 'First commit'
    }
  ]
}
const openReview = vi.fn(async () => {})
const refreshGit = vi.fn(async () => {})

beforeEach(() => {
  vi.clearAllMocks()
  useApp.setState({ openReview, refreshGit })
  api.graphLog.mockResolvedValue(graph)
  api.graphDetails.mockResolvedValue({
    message: 'First commit\n\nWhy it was made',
    files: [{ path: 'src/a.ts', code: 'A' }]
  })
  api.graphAct.mockResolvedValue('done')
})

/** Draws the graph and picks its second commit. */
async function pick() {
  render(
    <TooltipProvider>
      <GitGraph target={target} />
    </TooltipProvider>
  )
  await userEvent.click(await screen.findByRole('button', { name: /First commit/ }))
  return within(screen.getByRole('region', { name: 'First commit' }))
}

test('a commit shows its message and files, and more can be read', async () => {
  const details = await pick()
  expect(await details.findByText('Why it was made')).toBeInTheDocument()
  expect(details.getByText('src/a.ts')).toBeInTheDocument()
  expect(details.getByText('bbbbbbb · files: 1')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.graph.more }))
  await waitFor(() => expect(api.graphLog).toHaveBeenLastCalledWith(target, true, 400))
})

test('goes to a branch, and reads the graph and the status again', async () => {
  const details = await pick()
  await userEvent.click(details.getByRole('button', { name: 'Check out side' }))
  expect(api.graphAct).toHaveBeenCalledWith(target, 'bbbbbbbbbb', { kind: 'switch', name: 'side' })
  await waitFor(() => expect(api.graphLog).toHaveBeenCalledTimes(2))
  expect(refreshGit).toHaveBeenCalledWith(target)
})

test('conflicts open in Review', async () => {
  api.graphAct.mockResolvedValue('conflicts')
  const details = await pick()
  await userEvent.click(details.getByRole('button', { name: en.graph.cherryPick }))
  await waitFor(() => expect(openReview).toHaveBeenCalledWith(target))
})

test('a branch is named first; a refused name keeps the dialog', async () => {
  const details = await pick()
  api.graphAct.mockRejectedValueOnce({ code: 'git.branch_name', message: '' })
  await userEvent.click(details.getByRole('button', { name: en.graph.branchHere }))
  const box = await screen.findByRole('textbox', { name: en.graph.branchName })
  await userEvent.type(box, 'a..b{Enter}')
  await waitFor(() => expect(api.graphAct).toHaveBeenCalledTimes(1))
  await userEvent.clear(box)
  await userEvent.type(box, 'new{Enter}')
  await waitFor(() => expect(box).not.toBeInTheDocument())
  expect(api.graphAct).toHaveBeenLastCalledWith(target, 'bbbbbbbbbb', {
    kind: 'branch',
    name: 'new'
  })
})
