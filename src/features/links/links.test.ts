/** Tests for reading issue and pull request addresses. */
import { expect, test } from 'vitest'
import { parseLink } from './links'

test.each([
  ['https://github.com/o/r/issues/482', '#482', 'issue', null],
  ['https://github.com/o/r/pull/12/files#diff-1', '#12', 'pr', null],
  ['https://gitlab.com/g/sub/r/-/issues/7', '#7', 'issue', null],
  ['https://gitlab.com/g/r/-/work_items/7', '#7', 'issue', null],
  ['https://git.acme.dev/g/r/-/merge_requests/9/diffs', '!9', 'pr', null],
  [
    'https://linear.app/acme/issue/eng-214/export-reports-as-csv',
    'ENG-214',
    'ticket',
    'Export reports as csv'
  ],
  ['https://linear.app/acme/issue/ENG-214', 'ENG-214', 'ticket', null],
  ['https://acme.atlassian.net/browse/SHOP-9?focusedId=1', 'SHOP-9', 'ticket', null],
  [
    'https://acme.atlassian.net/jira/software/projects/SHOP/boards/1?selectedIssue=SHOP-9',
    'SHOP-9',
    'ticket',
    null
  ],
  ['https://jira.acme.dev/jira/browse/SHOP-9', 'SHOP-9', 'ticket', null]
])('%s', (url, label, kind, title) => {
  expect(parseLink(` ${url}\n`)).toEqual({ url, label, kind, title })
})

test.each([
  'https://github.com/o/r',
  'https://github.com/o/r/issues/new',
  'https://me:secret@github.com/o/r/issues/1',
  'see https://github.com/o/r/issues/1',
  'https://github.com/o/r/issues/1 https://github.com/o/r/issues/2',
  'javascript:alert(1)//issues/1',
  '#482'
])('%s is not one', (text) => expect(parseLink(text)).toBeNull())
