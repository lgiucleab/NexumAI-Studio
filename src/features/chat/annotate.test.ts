/** Tests for the notes on a picture: their text, boxes dragged any way, and the file's name. */
import { expect, test } from 'vitest'
import { boxOf, notesName, notesText } from './annotate'

test('the text numbers the notes as the picture does, marks without one included', () => {
  const mark = { x: 0, y: 0, w: 0, h: 0 }
  expect(
    notesText('`login.png`', [
      { ...mark, id: 7, note: ' Make this smaller ' },
      { ...mark, id: 9, note: '' }
    ])
  ).toBe('Notes on `login.png`:\n1. Make this smaller\n2. See mark 2')
})

test('a box can be dragged from any corner and stays inside the picture', () => {
  expect(boxOf(0.75, 0.5, 0.25, 1.4)).toEqual({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 })
})

test('the marked picture is named after the original', () => {
  expect(notesName('a.b.heic', 'png')).toBe('a.b-notes.png')
  expect(notesName('shot', 'jpg')).toBe('shot-notes.jpg')
})
