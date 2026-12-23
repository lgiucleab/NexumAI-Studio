/** Tests for the one status mark: a name for each state, and unread said with it. */
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import '../i18n'
import en from '../i18n/en.json'
import { STATUSES, StatusGlyph } from './StatusGlyph'

test('each state is a picture with its own name', () => {
  render(STATUSES.map((s) => <StatusGlyph key={s} status={s} />))
  for (const s of STATUSES) {
    expect(screen.getByRole('img', { name: en.activity.status[s] })).toBeInTheDocument()
  }
})

test('unread is said too', () => {
  render(<StatusGlyph status="done" unread />)
  expect(screen.getByRole('img', { name: 'Done · Unread' })).toBeInTheDocument()
})
