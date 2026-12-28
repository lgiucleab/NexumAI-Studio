/** Tests for moving between the parts of the window (F6) and through the sidebar's rows. */
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { onRowKey, usePartKeys } from './parts'

/** The window's parts, the panel shut or not. */
function Window({ shut = false }: { shut?: boolean }) {
  usePartKeys()
  return (
    <>
      <aside data-part tabIndex={-1} onKeyDown={onRowKey}>
        <input aria-label="search" />
        <button data-chat-row>one</button>
        <button data-chat-row aria-current>
          two
        </button>
        <button data-chat-row>three</button>
      </aside>
      <main data-part tabIndex={-1}>
        <div data-part tabIndex={0} aria-label="chat" />
        <textarea data-part aria-label="box" />
      </main>
      <aside data-part tabIndex={-1} aria-label="panel" inert={shut} />
      <div role="dialog">
        <button>in a dialog</button>
      </div>
    </>
  )
}

/** Presses F6 where the focus is, and tells where it went. */
function press(shiftKey = false) {
  fireEvent.keyDown(document.activeElement!, { key: 'F6', code: 'F6', shiftKey })
  const at = document.activeElement!
  return at.getAttribute('aria-label') ?? at.textContent
}

test('F6 goes through the parts and around, Shift+F6 back', () => {
  render(<Window />)
  expect([press(), press(), press(), press(), press()]).toEqual([
    'two',
    'chat',
    'box',
    'panel',
    'two'
  ])
  expect([press(true), press(true)]).toEqual(['panel', 'box'])
})

test('F6 skips a shut panel and leaves dialogs alone', () => {
  render(<Window shut />)
  screen.getByLabelText('box').focus()
  expect(press()).toBe('two')
  screen.getByText('in a dialog').focus()
  expect(press()).toBe('in a dialog')
})

test('Up and Down go through the rows and stop at the ends', () => {
  render(<Window />)
  const go = (key: string) => {
    fireEvent.keyDown(document.activeElement!, { key })
    return document.activeElement!.textContent
  }
  screen.getByText('two').focus()
  expect([go('ArrowDown'), go('ArrowDown'), go('ArrowUp'), go('ArrowUp'), go('ArrowUp')]).toEqual([
    'three',
    'three',
    'two',
    'one',
    'one'
  ])
  // In the search box the keys are the box's own.
  screen.getByLabelText('search').focus()
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(screen.getByLabelText('search'))
})
