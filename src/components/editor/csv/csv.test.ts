/** Tests for reading CSV text and editing it in place. */
import { expect, test } from 'vitest'
import {
  addColumn,
  addRow,
  cellsOf,
  findDelimiter,
  readCsv,
  removeColumn,
  removeRow,
  setCell,
  viewOf,
  type Delimiter
} from './csv'

const values = (text: string, d: Delimiter = ',') => {
  const csv = readCsv(text, d)
  return csv.rows.map((r) => cellsOf(csv, r).map((c) => c.value))
}
/** Quotes, a line break in a cell, spaces, Windows endings, a short row and no final line end. */
const ODD = 'name,note\r\n"Ana ""A""","one\r\ntwo"\r\n Ben , "x"\r\nshort\r\n"Li",'

test('cells are read as other programs read them', () => {
  expect(values(ODD)).toEqual([
    ['name', 'note'],
    ['Ana "A"', 'one\r\ntwo'],
    [' Ben ', ' "x"'],
    ['short'],
    ['Li', '']
  ])
  expect(values('')).toEqual([])
  expect(values('a\n')).toEqual([['a']])
  expect(values('a\n\nb')).toEqual([['a'], [''], ['b']])
  expect(values('\ufeffa,b\rc,d')).toEqual([
    ['a', 'b'],
    ['c', 'd']
  ])
  expect(values('a,"open')).toEqual([['a', 'open']])
})

test('an edited cell is the only thing that changes', () => {
  const csv = readCsv(ODD, ',')
  expect(setCell(csv, 2, 0, 'Bo')).toBe(ODD.replace(' Ben ', 'Bo'))
  expect(setCell(csv, 1, 0, 'Eva')).toBe(ODD.replace('"Ana ""A"""', '"Eva"'))
  expect(setCell(csv, 0, 1, 'a,"b"')).toBe(ODD.replace('note', '"a,""b"""'))
  expect(setCell(csv, 3, 1, 'x')).toBe(ODD.replace('short', 'short,x'))
  expect(setCell(csv, 3, 1, '')).toBe(ODD)
  expect(setCell(csv, 1, 1, 'one\r\ntwo')).toBe(ODD)
})

test('rows are added and removed, and the file ends as it did', () => {
  expect(addRow(readCsv('a,b\n1,2\n', ','), 1)).toBe('a,b\n,\n1,2\n')
  expect(addRow(readCsv('a,b\n1,2\n', ','), 2)).toBe('a,b\n1,2\n,\n')
  expect(addRow(readCsv('a,b\r\n1,2', ','), 2)).toBe('a,b\r\n1,2\r\n,')
  expect(addRow(readCsv('a\n', ','), 1)).toBe('a\n""\n')
  expect(addRow(readCsv('', ','), 0)).toBe('""\n')
  expect(removeRow(readCsv('a\nb\nc', ','), 1)).toBe('a\nc')
  expect(removeRow(readCsv('a\nb\nc', ','), 2)).toBe('a\nb')
  expect(removeRow(readCsv('a\nb\n', ','), 1)).toBe('a\n')
})

test('columns are added and removed in every row', () => {
  const csv = readCsv('a,b\n"x,y",2\nshort\n', ',')
  expect(addColumn(csv, 1)).toBe('a,,b\n"x,y",,2\nshort,\n')
  expect(addColumn(csv, 2)).toBe('a,b,\n"x,y",2,\nshort,,\n')
  expect(removeColumn(csv, 0)).toBe('b\n2\n\n')
  expect(removeColumn(csv, 1)).toBe('a\n"x,y"\nshort\n')
})

test('the delimiter is found', () => {
  expect(findDelimiter('a.csv', 'a,b\n1,2\n')).toBe(',')
  expect(findDelimiter('a.csv', 'name;price\nx;1,25\ny;2,50\n')).toBe(';')
  expect(findDelimiter('a.csv', 'a\tb, c\n1\t2\n')).toBe('\t')
  expect(findDelimiter('a.csv', 'a|b|c\n1|2|3\n')).toBe('|')
  expect(findDelimiter('a.tsv', 'a,b\n')).toBe('\t')
  expect(findDelimiter('a.csv', 'one\ntwo\n')).toBe(',')
})

test('sorting and filtering choose what is shown', () => {
  const csv = readCsv('n,name\n10,b\n9,a\n,c\n-1,B\n', ',')
  expect(viewOf(csv, { filter: '', sort: null })).toEqual([1, 2, 3, 4])
  expect(viewOf(csv, { filter: '', sort: { column: 0, down: false } })).toEqual([4, 2, 1, 3])
  expect(viewOf(csv, { filter: '', sort: { column: 0, down: true } })).toEqual([1, 2, 4, 3])
  expect(viewOf(csv, { filter: 'B', sort: null })).toEqual([1, 4])
})

test('a file of many megabytes is read in a moment', () => {
  const text = 'a,"b, b",c\n'.repeat(1_000_000)
  const start = performance.now()
  expect(readCsv(text, ',').rows.length).toBe(1_000_000)
  // Generous: it takes a fraction of a second.
  expect(performance.now() - start).toBeLessThan(5000)
})
