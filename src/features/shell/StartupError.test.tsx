/** Tests for the screen shown when the app's data can't be opened. */
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'

const relaunch = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch }))
const { StartupError } = await import('./StartupError')

test('it says what failed, keeps the technical words folded, and starts the app again', () => {
  render(<StartupError error={{ code: 'storage.sql', message: 'database is locked' }} />)
  expect(screen.getByText(en.errors.storage.sql)).toBeVisible()
  expect(screen.getByText('database is locked').closest('details')).not.toHaveAttribute('open')
  expect(screen.getByRole('button', { name: en.shell.getHelp })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: en.part.retry }))
  expect(relaunch).toHaveBeenCalled()
})
