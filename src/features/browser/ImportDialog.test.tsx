/** Tests for the cookie import dialog: nothing is picked for the user, and only picked sites are asked for. */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type { ImportSource } from '../../lib/api'

const T = en.browser.import
let chrome = [{ dir: 'Default', name: 'Personal' }]
let refuse: string | null = null
const asked: [string, ImportSource, string[]][] = []
vi.mock('../../lib/api', async (real) => ({
  ...(await real<object>()),
  browserProfiles: async () => [],
  browserImportSources: async () => chrome,
  browserImportSites: async () => [
    { site: 'mybank.com', cookies: 22 },
    { site: 'github.com', cookies: 14 }
  ],
  browserImportFile: async () => ({
    name: 'cookies.txt',
    sites: [{ site: 'linear.app', cookies: 6 }]
  }),
  browserImport: async (...args: [string, ImportSource, string[]]) => {
    asked.push(args)
    if (refuse) {
      throw { code: refuse, message: '' }
    }
    return { imported: 14, unread: 0 }
  }
}))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { ImportDialog } = await import('./ImportDialog')

/** The dialog for a profile called Work, and what closing it calls. */
function open() {
  const onClose = vi.fn()
  render(<ImportDialog profile={{ id: 'w1', name: 'Work', imported: null }} onClose={onClose} />)
  return onClose
}
/** The import button once `n` sites are picked. */
const go = (n: number) => screen.getByRole('button', { name: T.go.replace('{{n}}', String(n)) })

beforeEach(() => {
  chrome = [{ dir: 'Default', name: 'Personal' }]
  refuse = null
  asked.length = 0
})

test('nothing is picked at first, and only the picked site is imported', async () => {
  const onClose = open()
  const github = await screen.findByRole('checkbox', { name: /github\.com/ })
  for (const box of screen.getAllByRole('checkbox')) {
    expect(box).not.toBeChecked()
  }
  expect(go(0)).toBeDisabled()
  await userEvent.click(github)
  await userEvent.click(go(1))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(asked).toEqual([['w1', { kind: 'chrome', dir: 'Default' }, ['github.com']]])
})

test('a search hides the other sites but keeps what was picked', async () => {
  open()
  await userEvent.click(await screen.findByRole('checkbox', { name: /github\.com/ }))
  await userEvent.type(screen.getByRole('textbox', { name: T.search }), 'bank')
  expect(screen.queryByRole('checkbox', { name: /github\.com/ })).toBeNull()
  expect(go(1)).toBeEnabled()
})

test('a file is read instead, and what was picked from Chrome is let go', async () => {
  open()
  await userEvent.click(await screen.findByRole('checkbox', { name: /github\.com/ }))
  await userEvent.click(screen.getByRole('button', { name: T.file }))
  await userEvent.click(await screen.findByRole('checkbox', { name: /linear\.app/ }))
  await userEvent.click(go(1))
  await waitFor(() => expect(asked).toEqual([['w1', { kind: 'file' }, ['linear.app']]]))
})

test('without a Chrome to read, it says so and a file still works', async () => {
  chrome = []
  open()
  expect(await screen.findByText(T.noChrome)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: T.file }))
  expect(await screen.findByRole('checkbox', { name: /linear\.app/ })).toBeInTheDocument()
})

test('a refused system prompt is told in the dialog, which stays open', async () => {
  refuse = 'browser.import_denied'
  const onClose = open()
  await userEvent.click(await screen.findByRole('checkbox', { name: /github\.com/ }))
  await userEvent.click(go(1))
  expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.browser.import_denied)
  expect(onClose).not.toHaveBeenCalled()
  expect(go(1)).toBeEnabled()
})
