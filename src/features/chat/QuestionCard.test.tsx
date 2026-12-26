/** Tests for the agent's questions: number keys, several questions, own words, and skipping. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import { PermissionCard } from './PermissionCard'
import type { Item } from './transcript'

const T = en.chat.question
/** One question as Claude sends it. */
const ask = (question: string, labels: string[], multiSelect = false) => ({
  question,
  header: 'H',
  multiSelect,
  options: labels.map((label) => ({ label, description: `About ${label}` }))
})
const DB = ask('Which database?', ['SQLite', 'Postgres'])

/** Draws a chat with an empty composer (focused) and the card for `questions`. */
function setup(questions: unknown[], over: Partial<Extract<Item, { kind: 'permission' }>> = {}) {
  const onAnswer = vi.fn()
  const item: Extract<Item, { kind: 'permission' }> = {
    kind: 'permission',
    key: 'k',
    id: 'q1',
    tool: 'AskUserQuestion',
    input: { questions },
    state: 'open',
    automatic: false,
    answers: [],
    at: 0,
    ...over
  }
  const chat = (shown: boolean) => (
    <div data-chat-root="">
      <textarea data-composer="" aria-label="composer" />
      {shown && <PermissionCard item={item} client="claude" onAnswer={onAnswer} />}
    </div>
  )
  const { rerender } = render(chat(false))
  screen.getByRole('textbox', { name: 'composer' }).focus()
  return { onAnswer, show: () => rerender(chat(true)) }
}

test('a number key answers a single question at once', async () => {
  const { onAnswer, show } = setup([DB])
  show()
  await userEvent.keyboard('2')
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q1', 'allow', [['Postgres']])
  expect(screen.getByRole('textbox', { name: 'composer' })).toHaveValue('')
})

test('digits typed in a message stay in the message', async () => {
  const { onAnswer, show } = setup([DB])
  await userEvent.keyboard('port ')
  show()
  await userEvent.keyboard('2')
  expect(onAnswer).not.toHaveBeenCalled()
  expect(screen.getByRole('textbox', { name: 'composer' })).toHaveValue('port 2')
})

test('several questions go one by one, with several picks and own words', async () => {
  const { onAnswer, show } = setup([DB, ask('Extras?', ['Cache', 'Logs'], true), ask('Why?', [])])
  show()
  await userEvent.keyboard('1')
  expect(screen.getByText('Extras?')).toBeVisible()
  await userEvent.keyboard('12{Enter}')
  await userEvent.type(screen.getByRole('textbox', { name: T.own }), '3 reasons')
  await userEvent.click(screen.getByRole('button', { name: T.send }))
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q1', 'allow', [
    ['SQLite'],
    ['Cache', 'Logs'],
    ['3 reasons']
  ])
})

test('skipping declines, and nothing can be sent without an answer', async () => {
  const { onAnswer, show } = setup([DB])
  show()
  expect(screen.getByRole('button', { name: T.send })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: T.skip }))
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q1', 'deny')
})

test('an answered card shows what was chosen, and what was skipped', () => {
  const { show } = setup([DB, ask('Extras?', ['Cache'])], {
    state: 'allowed',
    answers: [['SQLite'], []]
  })
  show()
  expect(screen.getByText('SQLite')).toBeVisible()
  expect(screen.getByText(T.skipped)).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
})

test('a question with fixed answers takes no other', () => {
  const { show } = setup([{ ...DB, fixed: true }])
  show()
  expect(screen.getByRole('button', { name: /SQLite/ })).toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: T.own })).toBeNull()
})
