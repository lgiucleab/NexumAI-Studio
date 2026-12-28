/** Tests for Settings › Appearance › Status bar: the whole bar and each item. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import type { Account } from '../../lib/api'

const { default: en } = await import('../../i18n/en.json')
const { useApp, initialState } = await import('../../stores/app')
const { loadBar, useBar } = await import('./prefs')
const { useAwake } = await import('./awake')
const { BarSettings } = await import('./BarSettings')

beforeEach(() => {
  localStorage.clear()
  useBar.setState(loadBar())
  useApp.setState({ ...initialState, accounts: [{ id: 'c1', client: 'claude' } as Account] })
})

test('a switch hides the whole bar, and one per item hides that item', () => {
  render(<BarSettings />)
  fireEvent.click(screen.getByRole('switch', { name: en.statusBar.settings.show }))
  expect(useBar.getState().visible).toBe(false)
  const claude = en.statusBar.item.usage.replace('{{name}}', 'Claude')
  fireEvent.click(screen.getByRole('switch', { name: claude }))
  expect(useBar.getState().items).not.toContain('claude')
  expect(screen.queryByRole('switch', { name: /Codex/ })).toBeNull()
  expect(screen.getByRole('switch', { name: en.statusBar.item.ports })).toBeChecked()
  // The computer is kept awake while an agent works, until this is switched off.
  const awake = screen.getByRole('switch', { name: en.statusBar.awake.title })
  expect(awake).toBeChecked()
  expect(screen.getByText(en.statusBar.awake.agentDescription)).toBeInTheDocument()
  fireEvent.click(awake)
  expect(useAwake.getState().mode).toBe('off')
  fireEvent.click(awake)
  expect(useAwake.getState().mode).toBe('agent')
})
