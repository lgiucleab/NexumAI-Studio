/** Tests for links in chat replies: where a click opens them, and which are not links at all. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'

const openLink = vi.fn(async () => {})
vi.mock('../../lib/api', async (real) => ({ ...(await real<object>()), openLink }))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { setBrowserPrefs } = await import('../../lib/browserPrefs')
const { useApp } = await import('../../stores/app')
const { Markdown } = await import('../chat/Markdown')
const { Links } = await import('./Links')

const openBrowser = vi.fn()
beforeEach(() => {
  openLink.mockClear()
  openBrowser.mockClear()
  setBrowserPrefs({ links: 'ask' })
  useApp.setState({ openBrowser })
})
const show = (text: string) =>
  render(
    <TooltipProvider>
      <Links>
        <Markdown text={text} />
      </Links>
    </TooltipProvider>
  )

test('a click asks; Ctrl-click opens it here and with Shift in the system browser', () => {
  show('See [the docs](https://vitest.dev/guide)')
  const link = screen.getByRole('link', { name: 'the docs' })
  fireEvent.click(link)
  fireEvent.click(screen.getByRole('button', { name: en.terminal.link.builtin }))
  expect(openBrowser).toHaveBeenLastCalledWith('https://vitest.dev/guide')
  fireEvent.click(link, { ctrlKey: true, shiftKey: true })
  expect(openLink).toHaveBeenCalledWith('https://vitest.dev/guide')
})

test('Enter works like a click, and the place chosen in Settings skips the question', () => {
  setBrowserPrefs({ links: 'builtin' })
  show('[docs](https://vitest.dev/)')
  fireEvent.keyDown(screen.getByRole('link', { name: 'docs' }), { key: 'Enter' })
  expect(openBrowser).toHaveBeenCalledWith('https://vitest.dev/')
  expect(screen.queryByRole('button', { name: en.terminal.link.copy })).toBeNull()
})

test('only web addresses are links: a file path or another scheme stays text', () => {
  show('[a](src/main.rs) [b](mailto:x@y.z) [c](#top)')
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getByText('a')).toBeInTheDocument()
})

test('without the app around it (the phone page) a link stays text', () => {
  render(
    <TooltipProvider>
      <Markdown text="[docs](https://vitest.dev/)" />
    </TooltipProvider>
  )
  expect(screen.queryByRole('link')).toBeNull()
})
