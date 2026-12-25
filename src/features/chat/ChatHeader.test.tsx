/** Tests for the chat header: the title first, its project, the changes and the menu. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import { initialState, useApp } from '../../stores/app'
import { project, session } from '../panes/testing'
import { ChatHeader } from './ChatHeader'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))

const chat = session('s1')

beforeEach(() =>
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    projects: [project],
    sessions: { p1: [chat] }
  })
)

/** Renders the header of `chat`. */
const setup = (projectName = 'nexum', title = 'Fix sign-in gate') =>
  render(<ChatHeader projectName={projectName} title={title} session={chat} />)

test('the title comes first and is never squeezed out by the project', () => {
  setup()
  const title = screen.getByRole('heading', { name: 'Fix sign-in gate' })
  const place = screen.getByText('nexum')
  expect(title.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(title).toHaveClass('truncate')
  expect(place).toHaveClass('shrink-[4]')
})

test('Changes says how many files, and opens and closes the panel there', () => {
  const file = (path: string) => ({ path, index: null, work: 'M' })
  useApp.setState({
    rightPanel: false,
    git: { 's:s1': { files: [file('a'), file('b')] } as never }
  })
  setup()
  const button = screen.getByRole('button', { name: 'Changes 2' })
  fireEvent.click(button)
  expect(useApp.getState().rightPanel).toBe(true)
  expect(button).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(button)
  expect(useApp.getState().rightPanel).toBe(false)
})

test('⋯ opens the same menu as a right-click on the chat', () => {
  setup()
  fireEvent.click(screen.getByRole('button', { name: en.chatMenu.options }))
  expect(screen.getByRole('menuitem', { name: new RegExp(en.chatMenu.rename) })).toBeVisible()
})

test('the header keeps its right end clear for the fixed panel button only while the panel is hidden', () => {
  useApp.setState({ rightPanel: false })
  const { unmount } = setup()
  expect(screen.getByRole('banner')).toHaveClass('pr-[calc(var(--wc)+3rem)]')
  unmount()
  useApp.setState({ rightPanel: true })
  setup()
  expect(screen.getByRole('banner')).not.toHaveClass('pr-[calc(var(--wc)+3rem)]')
})
