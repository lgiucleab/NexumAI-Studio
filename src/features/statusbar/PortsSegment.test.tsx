/** Tests for the 🔌 segment: project ports counted, grouped by project, external ones folded, open and copy. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Port, PortScan } from '../../lib/api'

const scan = vi.fn<() => Promise<PortScan>>()
const stop = vi.fn(async (_port: number, _pid: number) => {})
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  portsScan: () => scan(),
  portsStop: (port: number, pid: number) => stop(port, pid)
}))
const copyText = vi.fn(async (_text: string) => {})
vi.mock('../../lib/toast', async (orig) => ({
  ...(await orig<object>()),
  copyText: (t: string) => copyText(t)
}))

const { default: en } = await import('../../i18n/en.json')
const { useApp, initialState } = await import('../../stores/app')
const { usePorts, scanPorts } = await import('./portScan')
const { PortsSegment } = await import('./PortsSegment')

const owner = (label: string) => ({ projectId: 'p1', label })
const port = (n: number, process: string | null, o: string | null): Port => ({
  id: `*:${n}:1`,
  port: n,
  pid: 1,
  process,
  url: `http://localhost:${n}`,
  owner: o ? owner(o) : null
})

beforeEach(async () => {
  scan.mockReset()
  scan.mockResolvedValue({
    ports: [
      port(3000, 'bun', 'web · dark-mode'),
      port(5173, 'node', 'demo-app'),
      port(5432, 'postgres', null)
    ],
    unavailable: null
  })
  usePorts.setState({ scan: null, at: 0, busy: false })
  useApp.setState({ ...initialState, activeProject: 'p1' })
  await scanPorts(true)
})

test('the segment counts project ports; the popover groups them and folds external ones', async () => {
  const user = userEvent.setup()
  render(<PortsSegment />)
  const trigger = screen.getByRole('button', { name: 'Ports, 2 project ports' })
  expect(trigger).toHaveTextContent('2 servers running')
  await user.click(trigger)
  expect(screen.getByText('2 project · 1 external')).toBeInTheDocument()
  expect(screen.getByText('demo-app')).toBeInTheDocument()
  expect(screen.getByText('web · dark-mode')).toBeInTheDocument()
  expect(screen.queryByText('postgres')).toBeNull()
  await user.click(screen.getByRole('button', { name: /External Ports/ }))
  expect(screen.getByText('postgres')).toBeInTheDocument()
})

test('Open shows the address in a browser tab of the active project; Copy copies it', async () => {
  const openBrowser = vi.fn()
  useApp.setState({ openBrowser })
  const user = userEvent.setup()
  render(<PortsSegment />)
  await user.click(screen.getByRole('button', { name: /Ports, 2/ }))
  await user.click(screen.getAllByRole('button', { name: en.statusBar.ports.open })[0])
  expect(openBrowser).toHaveBeenCalledWith('http://localhost:3000')
  await user.click(screen.getByRole('button', { name: /Ports, 2/ }))
  await user.click(screen.getAllByRole('button', { name: en.statusBar.ports.copy })[1])
  expect(copyText).toHaveBeenCalledWith('localhost:5173')
})

test('a failed scan keeps the last good rows and says why', async () => {
  scan.mockResolvedValue({ ports: [], unavailable: 'timeout' })
  await scanPorts(true)
  const user = userEvent.setup()
  render(<PortsSegment />)
  await user.click(screen.getByRole('button', { name: /Ports, 2/ }))
  expect(screen.getByText(en.statusBar.ports.timeout)).toBeInTheDocument()
  expect(screen.getByText('demo-app')).toBeInTheDocument()
})

test('Stop is only on project rows, asks once, and reads the list again', async () => {
  const user = userEvent.setup()
  render(<PortsSegment />)
  await user.click(screen.getByRole('button', { name: /Ports, 2/ }))
  await user.click(screen.getByRole('button', { name: /External Ports/ }))
  const stops = screen.getAllByRole('button', { name: en.statusBar.ports.stop })
  expect(stops).toHaveLength(2)
  await user.click(stops[0])
  expect(stop).not.toHaveBeenCalled()
  expect(screen.getByText('Stop bun on port 3000?')).toBeInTheDocument()
  scan.mockClear()
  await user.click(screen.getByRole('button', { name: en.statusBar.ports.stopNow }))
  expect(stop).toHaveBeenCalledExactlyOnceWith(3000, 1)
  expect(scan).toHaveBeenCalledOnce()
})
