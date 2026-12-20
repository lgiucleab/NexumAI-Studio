/** Tests for the empty chat: Orca's "Start a chat with {agent}" state. */
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { ChatEmpty } from './ChatEmpty'

test("names the account's CLI in the title and the line under it", () => {
  render(<ChatEmpty client="codex" />)
  expect(screen.getByText('Start a chat with Codex')).toBeTruthy()
  expect(
    screen.getByText('Ask Codex to inspect code, explain output, or make a change.')
  ).toBeTruthy()
})

test('says "the agent" while no account is chosen', () => {
  render(<ChatEmpty />)
  expect(screen.getByText('Start a chat with the agent')).toBeTruthy()
})

test('marks itself as a size container so short panes can hide the icon', () => {
  const { container } = render(<ChatEmpty client="claude" />)
  expect(container.querySelector('.chat-empty [data-empty-icon]')).toBeTruthy()
})
