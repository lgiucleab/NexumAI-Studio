/** Notebooks: reading, edits that leave the rest of the file alone, and a kernel's outputs. */
import { expect, test } from 'vitest'
import {
  cellText,
  clearOutputs,
  insertCell,
  insertCellText,
  moveCell,
  parseNotebook,
  removeCell,
  sameCells,
  setCell,
  setKind
} from './notebook'
import { applyOutput, pieces, stored, waysToShow, type Live } from './outputs'

/** As Jupyter writes it, with numbers JavaScript would write another way. */
const FILE = `{
 "cells": [
  {
   "cell_type": "markdown",
   "id": "a1",
   "metadata": {},
   "source": [
    "# Logins \\"{[\\\\\\"\\n",
    "per day"
   ]
  },
  {
   "cell_type": "code",
   "execution_count": 2,
   "id": "b2",
   "metadata": {"took": 1.0, "big": 12345678901234567890},
   "outputs": [
    {
     "data": {
      "text/plain": [
       "1.0"
      ]
     },
     "execution_count": 2,
     "metadata": {},
     "output_type": "execute_result"
    }
   ],
   "source": "df.mean()"
  }
 ],
 "metadata": {
  "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
  "scale": 1.50
 },
 "nbformat": 4,
 "nbformat_minor": 5
}
`

test('reads cells, their language and their outputs', () => {
  const nb = parseNotebook(`\uFEFF${FILE}`)!
  expect(nb.language).toBe('python')
  expect(nb.cells.map((c) => [c.key, c.kind, c.source, c.count])).toEqual([
    ['a1', 'markdown', '# Logins "{[\\"\nper day', null],
    ['b2', 'code', 'df.mean()', 2]
  ])
  expect(parseNotebook('{"worksheets": []}')).toBeNull()
  expect(parseNotebook('{"cells": [')).toBeNull()
})

test('cells without an id of their own are told by their place', () => {
  const cells = [{ cell_type: 'code', id: 'x' }, { cell_type: 'code', id: 'x' }, { id: 7 }]
  expect(parseNotebook(JSON.stringify({ cells }))!.cells.map((c) => c.key)).toEqual([
    'x',
    '#1',
    '#2'
  ])
})

test('an edit changes only its part of the file', () => {
  expect(setCell(FILE, 0, { source: '# Logins "{[\\"\nper week' })).toBe(
    FILE.replace('per day', 'per week')
  )
  // One string stays one string.
  expect(setCell(FILE, 1, { source: 'a\nb' })).toBe(FILE.replace('df.mean()', 'a\\nb'))
  expect(setCell(FILE, 1, { outputs: [], count: null })).toBe(
    FILE.replace(/"outputs": \[[^]*?\n   \]/, '"outputs": []').replace(
      '_count": 2',
      '_count": null'
    )
  )
  // Missing parts are added, in a file on one line too.
  expect(setCell('{"cells":[{"cell_type":"code"}]}', 0, { source: 'x', count: 1 })).toBe(
    '{"cells":[{"cell_type":"code","source":["x"],"execution_count":1}]}'
  )
  expect(setCell('{"cells":[{}]}', 0, { source: '', count: null })).toBe(
    '{"cells":[{"source":[],"execution_count":null}]}'
  )
})

test('cells are added, moved, removed and put back', () => {
  const kinds = (text: string) => parseNotebook(text)!.cells.map((c) => c.kind)
  const added = insertCell(FILE, 1, 'code')
  expect(kinds(added)).toEqual(['markdown', 'code', 'code'])
  expect(parseNotebook(added)!.cells[1].key).toMatch(/^[0-9a-f]{8}$/)
  expect(removeCell(added, 1)).toBe(FILE)
  // Ids came with 4.5.
  const old = FILE.replace('"nbformat_minor": 5', '"nbformat_minor": 4')
  expect(insertCell(old, 2, 'markdown')).not.toMatch(/"id": "(?!a1|b2)/)
  expect(moveCell(moveCell(FILE, 0, 1), 1, 0)).toBe(FILE)
  expect(kinds(moveCell(FILE, 0, 1))).toEqual(['code', 'markdown'])
  expect(insertCellText(removeCell(FILE, 0), 0, cellText(FILE, 0))).toBe(FILE)
  const none = removeCell(removeCell(FILE, 0), 0)
  expect(none).toContain('"cells": [],')
  expect(kinds(insertCell(none, 0, 'code'))).toEqual(['code'])
})

test('a cell changes kind, and only code keeps outputs', () => {
  const text = setKind(FILE, 1, 'markdown')
  expect(JSON.parse(cellText(text, 1))).not.toHaveProperty('outputs')
  expect(JSON.parse(cellText(setKind(text, 1, 'code'), 1))).toMatchObject({
    cell_type: 'code',
    outputs: [],
    execution_count: null
  })
  expect(parseNotebook(clearOutputs(FILE))!.cells[1]).toMatchObject({ outputs: [], count: null })
})

test('a running cell gathers its outputs as Jupyter does', () => {
  const say = (live: Live, ...said: [string, Record<string, unknown>][]) =>
    said.reduce((l, [kind, content]) => applyOutput(l, kind, content), live)
  const none: Live = { outputs: [], clearNext: false }
  const out = (text: string, name = 'stdout'): [string, Record<string, unknown>] => [
    'stream',
    { name, text }
  ]
  // Text joins, and a progress bar's \r rewrites its line even across messages.
  const bar = say(none, out('go\n 10%\r'), out(' 50%\r'), out('100%\r\n'), out('!', 'stderr'))
  expect(bar.outputs.map((o) => o.text)).toEqual(['go\n100%\n', '!'])
  expect(stored(bar.outputs)[0].text).toEqual(['go\n', '100%\n'])
  // clear_output waits for the next output when asked to.
  const waits = say(bar, ['clear_output', { wait: true }])
  expect(waits.outputs).toHaveLength(2)
  expect(say(waits, out('new')).outputs).toMatchObject([{ text: 'new' }])
  // A display is updated by its id, which the file doesn't keep.
  const shown = { data: { 'text/plain': 'a' }, transient: { display_id: 'd' } }
  const updated = say(
    none,
    ['display_data', shown],
    ['update_display_data', { ...shown, data: { 'text/plain': 'b' } }]
  )
  expect(stored(updated.outputs)).toEqual([
    { output_type: 'display_data', data: { 'text/plain': 'b' }, metadata: {} }
  ])
})

test('the richest way to show an output comes first', () => {
  const data = { 'text/plain': ['<fig>'], 'image/png': 'aG\nk=', 'text/html': ['<b>', 'x</b>'] }
  expect(waysToShow({ output_type: 'display_data', data })).toEqual([
    { as: 'html', text: '<b>x</b>' },
    { as: 'image', src: 'data:image/png;base64,aGk=' },
    { as: 'text', text: '<fig>', error: false }
  ])
  expect(waysToShow({ output_type: 'error', ename: 'E', evalue: 'no', traceback: [] })).toEqual([
    { as: 'text', text: 'E: no', error: true }
  ])
})

test('terminal colors become styled pieces', () => {
  expect(pieces('a\x1b[0;31mred\x1b[1mbold\x1b[0m b\x1b[2K')).toEqual([
    { text: 'a', bold: false },
    { text: 'red', color: 1, bold: false },
    { text: 'bold', color: 1, bold: true },
    { text: ' b', bold: false }
  ])
  expect(pieces('\x1b[38;5;28;48;5;9mx\x1b[38;2;1;2;3my\x1b[39mz').map((p) => p.color)).toEqual([
    'rgb(0 135 0)',
    'rgb(1 2 3)',
    undefined
  ])
})

test('cells that did not change stay the same objects', () => {
  const before = parseNotebook(FILE)!
  const after = sameCells(parseNotebook(setCell(FILE, 0, { source: 'x' })), before)!
  expect(after.cells[0].source).toBe('x')
  expect(after.cells[1]).toBe(before.cells[1])
})
