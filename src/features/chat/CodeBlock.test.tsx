/** Tests for code blocks: copying says so in the block and in a toast. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import { successToasts } from '../../test/toasts'
import { CodeBlock } from './CodeBlock'

test('copying a code block shows a Copied toast', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(
    <CodeBlock label="ts" copyText="const a = 1">
      <code>const a = 1</code>
    </CodeBlock>
  )
  await act(async () => fireEvent.click(screen.getByRole('button', { name: en.chat.copy })))
  expect(writeText).toHaveBeenCalledWith('const a = 1')
  expect(successToasts()).toEqual([en.toast.copied])
})
