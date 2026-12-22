/** Tests for editing Markdown without touching the rest of the file. */
import { Editor } from '@tiptap/core'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { servePierreWasm } from '../../../test/pierre'
import { markdownExtensions } from './extensions'
import { pastedMarkdown, relativePath } from './insert'
import { Keeper, MAX_RICH, readKept, roomy } from './keep'

let editor: Editor | null = null
afterEach(() => {
  editor?.destroy()
  editor = null
})
beforeAll(servePierreWasm)

/** Opens a file, lets `edit` change it, and gives the text that would be saved. */
function edited(text: string, edit: (e: Editor) => void = () => {}): string {
  const kept = readKept(text)
  if ('why' in kept) {
    throw new Error(`refused: ${kept.why} at ${kept.line}`)
  }
  editor?.destroy()
  editor = new Editor({
    extensions: markdownExtensions({ loadImage: async () => null }),
    content: { type: 'doc', content: roomy(kept.content) },
    enableContentCheck: true
  })
  const keeper = new Keeper(kept, editor.state.doc)
  edit(editor)
  return keeper.write(editor.state.doc)
}

/** Types `add` right after the first `after` in the document. */
const type = (after: string, add: string) => (e: Editor) => {
  let at = -1
  e.state.doc.descendants((node, pos) => {
    const i = node.isText ? node.text!.indexOf(after) : -1
    if (at === -1 && i !== -1) {
      at = pos + i + after.length
    }
  })
  e.view.dispatch(e.state.tr.insertText(add, at))
}

/** Odd but valid Markdown, none of it as the editor would write it. */
const ODD = `Title
=====

*  one
*  two
   wrapped


| a|b |
|--|:-:|
| \`x \\| y\` | [![i](a.png)](http://u) |

1) first

   \`\`\`js
   code()
   \`\`\`
2) second
***
__bold__ and *\`code\`*\\
next
`

test('a file nobody edited is written exactly as it was', () => {
  for (const text of [ODD, ODD.trimEnd(), `\n\n${ODD}\n\n`, ODD.replaceAll('\n', '\r\n')]) {
    expect(edited(text)).toBe(text)
  }
})

test('an edit changes its own block and nothing else', () => {
  expect(edited(ODD, type('next', '!'))).toBe(
    // Two blocks without a blank line between them get one: an edited block could run into the other.
    ODD.replace('***\n', '***\n\n').replace('next', 'next!')
  )
  expect(edited(ODD, type('wrapped', '!'))).toBe(
    ODD.replace('*  one\n*  two\n   wrapped\n\n\n', '* one\n* two\n  wrapped!\n\n')
  )
})

test('Windows line endings and the settings at the top survive an edit', () => {
  const text = '---\r\ntitle: x\r\n---\r\n\r\nHello\r\n\r\n- a\r\n'
  expect(edited(text, type('Hello', ' you'))).toBe(text.replace('Hello', 'Hello you'))
})

test('changing something and changing it back leaves the file as it was', () => {
  const out = edited(ODD, (e) => {
    type('two', 'X')(e)
    e.commands.undo()
  })
  expect(out).toBe(ODD)
})

test('deleting a block leaves the ones around it apart, as they were', () => {
  const out = edited('a\n\n\nb\n\nc\n', (e) => {
    e.view.dispatch(e.state.tr.delete(3, 6))
  })
  expect(out).toBe('a\n\n\nc\n')
})

test('an empty file takes text and ends with a new line', () => {
  expect(edited('')).toBe('')
  expect(edited('\n')).toBe('\n')
  expect(
    edited('', (e) => {
      e.commands.insertContent('Hi')
    })
  ).toBe('Hi\n')
})

test('callouts and toggles are written the way GitHub reads them', () => {
  const callout = '> [!WARNING]\n> Careful\n'
  expect(edited(callout, type('Careful', '!'))).toBe('> [!WARNING]\n> Careful!\n')
  const toggle = '<details>\n<summary>More &amp; more</summary>\n\nInside\n\n</details>\n'
  expect(edited(toggle, type('Inside', '!'))).toBe(toggle.replace('Inside', 'Inside!'))
})

test('two lists in a row stay two lists when one is edited', () => {
  const out = edited('- a\n\n* b\n', type('b', '!'))
  const kept = readKept(out)
  expect('content' in kept && kept.content.length).toBe(2)
})

test('typed signs stay text', () => {
  expect(edited('a\n', type('a', ' *b* <c>'))).toBe('a \\*b\\* \\<c>\n')
})

test('what the editor would lose is refused, with its line', () => {
  expect(readKept('a\n\n<div>x</div>\n')).toEqual({ why: 'html', line: 3 })
  expect(readKept('---\nx: 1\n---\n\na <kbd>b</kbd>\n')).toEqual({ why: 'html', line: 5 })
  expect(readKept('a[^1]\n\n[^1]: note\n')).toEqual({ why: 'references', line: 1 })
  expect(readKept('a\r\nb\n')).toEqual({ why: 'endings', line: 1 })
  expect(readKept('- [ ] a\n- b\n')).toEqual({ why: 'other', line: 1 })
  expect(readKept('x'.repeat(MAX_RICH + 1))).toEqual({ why: 'big', line: 1 })
})

test('links to files are relative to the file they are in', () => {
  expect(relativePath('README.md', 'src/a b.ts')).toBe('src/a%20b.ts')
  expect(relativePath('docs/x/a.md', 'docs/b.md')).toBe('../b.md')
  expect(relativePath('docs/a.md', 'docs/a.md')).toBe('a.md')
  expect(relativePath('a.md', 'c#1?.md')).toBe('c%231%3F.md')
})

test('pasted Markdown becomes formatted text; what does not fit is left as text', () => {
  edited('a\n')
  expect(pastedMarkdown(editor!.schema, '- [ ] do')?.content.firstChild?.type.name).toBe('taskList')
  expect(pastedMarkdown(editor!.schema, '<div>x</div>')).toBeNull()
})
