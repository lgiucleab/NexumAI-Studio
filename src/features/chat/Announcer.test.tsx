/** Tests for what a screen reader hears about the open chat. */
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import en from '../../i18n/en.json'
import { Announcer } from './Announcer'

test('says when an answer is ready, a permission is asked and a turn failed', () => {
  const { rerender } = render(<Announcer chat="a" running={false} failed={false} />)
  const said = () => screen.getByTestId('announcer').textContent
  // Opening a chat says nothing.
  expect(said()).toBe('')
  rerender(<Announcer chat="a" running failed={false} />)
  expect(said()).toBe('')
  rerender(<Announcer chat="a" running request="p1" failed={false} />)
  expect(said()).toBe(en.chat.announce.asks)
  rerender(<Announcer chat="a" running failed={false} />)
  rerender(<Announcer chat="a" running={false} failed={false} />)
  expect(said()).toBe(en.chat.announce.ready)
  rerender(<Announcer chat="a" running failed={false} />)
  rerender(<Announcer chat="a" running={false} failed />)
  expect(said()).toBe(en.chat.announce.failed)
})

test('another chat that has ended is not news', () => {
  const { rerender } = render(<Announcer chat="a" running failed={false} />)
  rerender(<Announcer chat="b" running={false} failed={false} />)
  expect(screen.getByTestId('announcer').textContent).toBe('')
  rerender(<Announcer chat="c" running request="p9" failed={false} />)
  expect(screen.getByTestId('announcer').textContent).toBe('')
})
