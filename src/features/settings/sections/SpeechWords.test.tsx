/** Tests for the user's own dictation words in Settings. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import en from '../../../i18n/en.json'
import { saved, setChatPrefs } from '../../../lib/chat-prefs'
import { SpeechWords } from './SpeechWords'

beforeEach(() => setChatPrefs({ speechWords: [] }))

test('a word is added, filled in and kept, and removed', () => {
  render(<SpeechWords />)
  fireEvent.click(screen.getByRole('button', { name: en.speech.addWord }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Heard 1' }), {
    target: { value: 'next um' }
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Written 1' }), {
    target: { value: 'Nexum' }
  })
  expect(saved().speechWords).toEqual([{ heard: 'next um', write: 'Nexum' }])
  fireEvent.click(screen.getByRole('button', { name: 'Remove word 1' }))
  expect(saved().speechWords).toEqual([])
})
