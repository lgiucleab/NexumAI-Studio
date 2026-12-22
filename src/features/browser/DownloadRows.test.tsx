/** Tests for the download rows of a Browser tab. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type { BrowserDownload } from '../../lib/api'

/** What the rows asked the backend to do: [download, action]. */
const asked: [number, string][] = []
let say: (e: { payload: BrowserDownload }) => void = () => {}
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: typeof say) => {
    if (name === 'browser://download') {
      say = fn
    }
    return () => {}
  }
}))
vi.mock('../../lib/api', async (real) => ({
  ...(await real<object>()),
  browserDownload: async (id: number, action: string) => void asked.push([id, action])
}))
const { DownloadRows } = await import('./DownloadRows')
const { forgetDownloads, useDownloads, watchDownloads } = await import('./downloads')

/** One report of the backend's, about a file that is half there. */
const report = (over: Partial<BrowserDownload>): BrowserDownload => ({
  id: 1,
  name: 'report.pdf',
  from: 'example.com',
  received: 3_100_000,
  total: 8_400_000,
  state: 'running',
  project: 'p1',
  tab: 'b1',
  ...over
})
/** Sends a report to the rows. */
const told = (over: Partial<BrowserDownload>) => act(() => say({ payload: report(over) }))
let stop = () => {}

beforeEach(() => {
  stop = watchDownloads()
  render(<DownloadRows tab="b1" />)
})
afterEach(() => {
  cleanup()
  stop()
  asked.length = 0
  useDownloads.setState({ rows: [] })
})

test('a running download says how far it is, and can be cancelled', () => {
  told({})
  expect(screen.getByRole('listitem')).toHaveTextContent(
    'report.pdfDownloading from example.com · 3.1 MB of 8.4 MB'
  )
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '37')
  fireEvent.click(screen.getByRole('button', { name: en.common.cancel }))
  expect(asked).toEqual([[1, 'cancel']])
})

test('without a known size only what arrived is said', () => {
  told({ total: null })
  expect(screen.getByRole('listitem')).toHaveTextContent('Downloading from example.com · 3.1 MB')
  expect(screen.queryByRole('progressbar')).toBeNull()
})

test('a finished download opens, shows its folder, and goes away only when asked to', () => {
  told({})
  told({ state: 'done', received: 8_400_000 })
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByRole('status')).toHaveTextContent(en.browser.download.done)
  // Nothing opens by itself.
  expect(asked).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: en.browser.download.open }))
  fireEvent.click(screen.getByRole('button', { name: /file manager|Finder|Explorer/ }))
  fireEvent.click(screen.getByRole('button', { name: en.browser.download.dismiss }))
  expect(asked).toEqual([
    [1, 'open'],
    [1, 'show'],
    [1, 'dismiss']
  ])
  expect(screen.queryByRole('listitem')).toBeNull()
})

test('a failed, cancelled or refused download says so, and has nothing to open', () => {
  for (const state of ['failed', 'canceled', 'refused'] as const) {
    told({ state })
    expect(screen.getByRole('status')).toHaveTextContent(en.browser.download[state])
    expect(screen.queryByRole('button', { name: en.browser.download.open })).toBeNull()
  }
})

test("another tab's downloads stay in that tab, and go with it", () => {
  told({ tab: 'b2' })
  expect(screen.queryByRole('listitem')).toBeNull()
  expect(useDownloads.getState().rows).toHaveLength(1)
  act(() => forgetDownloads(new Set(['b1'])))
  expect(useDownloads.getState().rows).toEqual([])
})
