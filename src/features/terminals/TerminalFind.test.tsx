/** Tests for the terminal's find bar. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import { TerminalFind } from './TerminalFind'

/** A search addon whose calls are spies; `report` plays the addon's result event. */
function addon() {
  let listener: (r: { resultIndex: number; resultCount: number }) => void = () => {}
  return {
    findNext: vi.fn((_term: string, _o?: object) => true),
    findPrevious: vi.fn((_term: string, _o?: object) => true),
    clearDecorations: vi.fn(),
    onDidChangeResults: (fn: typeof listener) => {
      listener = fn
      return { dispose: () => {} }
    },
    report: (r: { resultIndex: number; resultCount: number }) => act(() => listener(r))
  }
}

/** Renders an open bar over a fresh addon. */
function open() {
  const search = addon()
  const onClose = vi.fn()
  render(<TerminalFind search={search as never} onClose={onClose} />)
  return { search, onClose, box: screen.getByRole('textbox', { name: en.terminal.find.label }) }
}

test('it searches as you type and shows where the current match is', () => {
  const { search, box } = open()
  expect(box).toHaveFocus()
  fireEvent.change(box, { target: { value: 'login' } })
  expect(search.findNext).toHaveBeenLastCalledWith(
    'login',
    expect.objectContaining({ incremental: true })
  )
  search.report({ resultIndex: 1, resultCount: 3 })
  expect(screen.getByText('2/3')).toBeInTheDocument()
  search.report({ resultIndex: -1, resultCount: 1000 })
  expect(screen.getByText('1000+')).toBeInTheDocument()
  search.report({ resultIndex: -1, resultCount: 0 })
  expect(screen.getByText(en.terminal.find.noResults)).toBeInTheDocument()
})

test('Enter goes to the next match, Shift+Enter to the previous; the arrows too', () => {
  const { search, box } = open()
  fireEvent.change(box, { target: { value: 'x' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(search.findNext).toHaveBeenLastCalledWith(
    'x',
    expect.objectContaining({ incremental: false })
  )
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
  expect(search.findPrevious).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: en.terminal.find.previous }))
  fireEvent.click(screen.getByRole('button', { name: en.terminal.find.next }))
  expect(search.findPrevious).toHaveBeenCalledTimes(2)
})

test('case and regex toggles search again with the new options', () => {
  const { search, box } = open()
  fireEvent.change(box, { target: { value: 'a.c' } })
  const regex = screen.getByRole('button', { name: en.terminal.find.regex })
  fireEvent.click(regex)
  expect(regex).toHaveAttribute('aria-pressed', 'true')
  expect(search.findNext).toHaveBeenLastCalledWith('a.c', expect.objectContaining({ regex: true }))
  fireEvent.click(screen.getByRole('button', { name: en.terminal.find.caseSensitive }))
  expect(search.findNext).toHaveBeenLastCalledWith(
    'a.c',
    expect.objectContaining({ regex: true, caseSensitive: true })
  )
})

test('whole word is a toggle of its own', () => {
  const { search, box } = open()
  fireEvent.change(box, { target: { value: 'ok' } })
  expect(search.findNext).toHaveBeenLastCalledWith(
    'ok',
    expect.objectContaining({ wholeWord: false })
  )
  const word = screen.getByRole('button', { name: en.terminal.find.wholeWord })
  fireEvent.click(word)
  expect(word).toHaveAttribute('aria-pressed', 'true')
  expect(search.findNext).toHaveBeenLastCalledWith(
    'ok',
    expect.objectContaining({ wholeWord: true })
  )
})

test('Escape and × close it', () => {
  const { box, onClose } = open()
  fireEvent.change(box, { target: { value: 'x' } })
  fireEvent.keyDown(box, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: en.terminal.find.close }))
  expect(onClose).toHaveBeenCalledTimes(2)
})

test('closing clears the matches it highlighted', () => {
  const search = addon()
  const { unmount } = render(<TerminalFind search={search as never} onClose={() => {}} />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } })
  unmount()
  expect(search.clearDecorations).toHaveBeenCalled()
})
