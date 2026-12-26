/** Tests for Settings → Shortcuts: a quick command gets a key, and one already in use says so. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../../i18n/en.json'
import * as api from '../../../lib/api'
import { useKeys } from '../../../lib/keyboard/shortcuts'
import { initialState, useApp } from '../../../stores/app'
import { ShortcutsSection } from './Shortcuts'

beforeEach(() => {
  vi.spyOn(api, 'keysRead').mockResolvedValue({ keys: {}, broken: false })
  vi.spyOn(api, 'keysWrite').mockResolvedValue(undefined)
  vi.spyOn(api, 'browserKeys').mockResolvedValue(undefined)
  useKeys.setState({ changed: {}, broken: false, recording: false })
  const command = { projectId: 'p1', agent: null, appendEnter: true, createdAt: 1 }
  useApp.setState({
    ...initialState,
    projects: [{ id: 'p1', name: 'demo-app' }] as never,
    commands: { p1: [{ ...command, id: 'c1', label: 'Test', command: 'bun run test' }] }
  })
})

test('a quick command gets a key; the same keys as a fixed shortcut are said', async () => {
  render(<ShortcutsSection />)
  const button = await screen.findByRole('button', {
    name: en.keys.changeOf.replace('{{name}}', 'Test')
  })
  expect(button).toHaveTextContent(en.keys.add)
  expect(screen.getByText('demo-app · bun run test')).toBeInTheDocument()
  fireEvent.click(button)
  fireEvent.keyDown(button, { key: 'k', code: 'KeyK', ctrlKey: true })
  expect(api.keysWrite).toHaveBeenLastCalledWith({ 'quick:c1': 'CmdOrCtrl+K' })
  const said = en.keys.also.replace('{{names}}', en.keys.name.jump)
  expect(await screen.findByText((text) => text.includes(said))).toBeInTheDocument()
})
