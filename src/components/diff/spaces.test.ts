/** Tests for the marks on spaces and tabs. */
import { expect, test } from 'vitest'
import { markSpaces } from './spaces'

test('spaces and tabs get a mark and keep their text; twice changes nothing more', () => {
  const root = document.createElement('div')
  root.innerHTML = '<div data-line="1"><span>\t  a b</span></div><div>  no</div>'
  markSpaces(root)
  const marks = () => [...root.querySelectorAll('[data-ws]')].map((e) => e.getAttribute('data-ws'))
  expect(marks()).toEqual(['→', '··', '·'])
  expect(root.querySelector('[data-line]')!.textContent).toBe('\t  a b')
  markSpaces(root)
  expect(marks()).toHaveLength(3)
})
