/** Tests for the Markdown view's Tiptap setup: Orca's extension set reads GFM, math and details. */
import { Editor, type JSONContent } from '@tiptap/core'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { servePierreWasm } from '../../../test/pierre'
import { markdownExtensions } from './extensions'
import { imagePath } from './images'
import { blocksIn, parseTree } from './mdast'

let editor: Editor | null = null
afterEach(() => editor?.destroy())

/** The node types in a parsed document, depth first. */
function types(node: JSONContent): string[] {
  return [node.type ?? '', ...(node.content ?? []).flatMap(types)]
}

/** An editor with `md` in it, as the view makes it. */
function parse(md: string) {
  editor?.destroy()
  editor = new Editor({
    extensions: markdownExtensions({ loadImage: async () => null }),
    content: { type: 'doc', content: blocksIn(parseTree(md).children) },
    enableContentCheck: true
  })
  return editor
}

const DOC = `# demo-app

See [the notes](https://example.com/notes) and run \`bun install\`.

- [x] Password hashing
- [ ] Rate limits

| Command | What it does |
| --- | --- |
| bun dev | Runs the app |

$$
E = mc^2
$$

Inline $a^2$ too.

\`\`\`ts
export const a = 1
\`\`\`

![logo](docs/logo.png)
`

// Every parse may start the highlighter's WASM load; it must find the file.
beforeAll(servePierreWasm)

test('Orca extension set reads headings, task lists, tables, math, code and images', () => {
  const found = new Set(types(parse(DOC).getJSON()))
  for (const type of [
    'heading',
    'taskList',
    'taskItem',
    'table',
    'tableHeader',
    'tableCell',
    'blockMath',
    'inlineMath',
    'codeBlock',
    'image'
  ]) {
    expect(found, type).toContain(type)
  }
})

test('links and inline code stay marks, and the code block keeps its language', () => {
  const html = parse(DOC).getHTML()
  expect(html).toContain('href="https://example.com/notes"')
  expect(html).toContain('<code>bun install</code>')
  const code = parse(DOC)
    .getJSON()
    .content!.find((n) => n.type === 'codeBlock')!
  expect(code.attrs?.language).toBe('ts')
})

test('image paths resolve inside the project; remote images are not fetched', () => {
  expect(imagePath('docs/README.md', 'logo.png')).toBe('docs/logo.png')
  expect(imagePath('docs/README.md', './img/a.png')).toBe('docs/img/a.png')
  expect(imagePath('docs/README.md', '../logo.png')).toBe('logo.png')
  expect(imagePath('README.md', '/assets/a.png')).toBe('assets/a.png')
  expect(imagePath('README.md', 'a%20b.png')).toBe('a b.png')
  expect(imagePath('README.md', '../../etc/passwd.png')).toBeNull()
  expect(imagePath('README.md', 'https://example.com/a.png')).toBeNull()
  expect(imagePath('README.md', '//example.com/a.png')).toBeNull()
  expect(imagePath('README.md', 'file:///etc/a.png')).toBeNull()
})

test('code blocks are coloured by the shared highlighter once its WASM has loaded', async () => {
  const { ensurePierreHighlightsLoaded } = await import('../../../lib/syntax/pierre-loader')
  await ensurePierreHighlightsLoaded()
  const e = parse('```ts\nexport const a = 1\n```')
  const pre = e.view.dom.querySelector('pre')!
  expect(pre.querySelectorAll('.code-hl').length).toBeGreaterThan(1)
  expect(pre.textContent).toBe('export const a = 1')
})
