/** Tests for ClientBadge: real logos, no letters. */
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import en from '../i18n/en.json'
import type { ClientKind } from '../lib/api'
import { ClientBadge } from './ClientBadge'

test('renders the claude logo, not a letter', () => {
  const { container } = render(<ClientBadge client="claude" />)
  expect(screen.queryByText('C')).toBeNull()
  expect(container.querySelector('img')?.getAttribute('src')).toContain('claude')
})

test('opencode uses currentColor', () => {
  const { container } = render(<ClientBadge client="open_code" />)
  expect(container.querySelector('svg [fill="currentColor"]')).not.toBeNull()
})

test.each(Object.keys(en.clients) as ClientKind[])(
  '%s has its own logo, not a letter',
  (client) => {
    const { container } = render(<ClientBadge client={client} />)
    expect(container.textContent).toBe('')
    // OpenCode's drawing, an image, or a mark that takes the text's colour.
    expect(container.innerHTML).toMatch(/^<svg|\.svg|image\/svg/)
  }
)
