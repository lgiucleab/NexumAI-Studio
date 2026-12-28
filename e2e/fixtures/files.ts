/** The mocked backend's project files: listing, searching, reading and saving them. */

/** The fixture project's files. */
const LOGIN_TS =
  "import { hash } from './hash'\n\n/** Signs a user in. */\nexport async function login(name: string, pw: string) {\n  return hash(pw)\n}\n"
const README = `# demo-app

See [the notes](https://example.com/notes) and run \`bun install\`.

- [x] Password hashing
- [ ] Rate limits

| Command | What it does |
| --- | --- |
| bun dev | Runs the app |

$$
E = mc^2
$$

\`\`\`ts
export const a = 1
\`\`\`

![logo](docs/logo.png) ![remote](https://example.com/x.png)
`
const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/** A one-page PDF whose text says "cache" twice (step 2.14's viewer). */
const SPEC_PDF =
  'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA1IDAgUiA+PiA+PiAvQ29udGVudHMgNCAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCAxMjUgPj4Kc3RyZWFtCkJUIC9GMSAxOCBUZiA3MiA3MjAgVGQgKDEuIENhY2hpbmcpIFRqIDAgLTI4IFRkIC9GMSAxMiBUZiAoRXZlcnkgcmVxdWVzdCBmaXJzdCBhc2tzIHRoZSBjYWNoZS4gQSBtaXNzIGZpbGxzIHRoZSBjYWNoZS4pIFRqIEVUCmVuZHN0cmVhbQplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvRm9udCAvU3VidHlwZSAvVHlwZTEgL0Jhc2VGb250IC9IZWx2ZXRpY2EgPj4KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDAwMDAwIG4gCjAwMDAwMDAxMTUgMDAwMDAgbiAKMDAwMDAwMDI0MSAwMDAwMCBuIAowMDAwMDAwNDE3IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNiAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKNDg3CiUlRU9GCg=='

/** Folders made in the page: `__files` only knows files. */
const made = new Set<string>()

/** The project's files that git follows. */
const tracked = () => [
  ...new Set([
    'README.md',
    'src/login.ts',
    'docs/logo.png',
    'docs/spec.pdf',
    ...Object.keys(window.__files)
  ])
]

/** What a folder holds. */
function list(folder: string) {
  const names = new Map<string, { isFolder: boolean; ignored: boolean }>()
  for (const f of [...tracked(), ...[...made].map((m) => `${m}/`), 'dist/login.js']) {
    if (!folder || f.startsWith(`${folder}/`)) {
      const [name, ...rest] = f.slice(folder ? folder.length + 1 : 0).split('/')
      if (name) {
        names.set(name, { isFolder: rest.length > 0, ignored: f.startsWith('dist/') })
      }
    }
  }
  return [...names].map(([name, e]) => ({ name, ...e }))
}

/** Gives the files of `from` (a file or a folder) new paths; null removes them. */
function move(from: string, to: string | null) {
  for (const [path, text] of Object.entries(window.__files)) {
    if (path === from || path.startsWith(`${from}/`)) {
      delete window.__files[path]
      if (to !== null) {
        window.__files[to + path.slice(from.length)] = text
      }
    }
  }
}

/** The messages put aside. */
const kept: Record<string, unknown>[] = []

/** The commands about files, by name. */
export const fileReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  // One project file, for the Files tab and the code editor.
  git_files: ({ ignored }) => (ignored ? ['dist/login.js'] : tracked()),
  files_list: ({ folder }) => list(String(folder)),
  files_create: ({ path, folder }) => {
    if (tracked().includes(String(path))) {
      throw { code: 'file.exists', message: '' }
    }
    if (folder) {
      made.add(String(path))
    } else {
      window.__files[String(path)] = ''
    }
  },
  files_rename: ({ path, to }) => move(String(path), String(to)),
  files_trash: ({ path }) => move(String(path), null),
  // Plain text only: enough for the pages that search.
  search_project: (args) =>
    Object.entries({ 'src/login.ts': LOGIN_TS, ...window.__files }).flatMap(([path, text]) => {
      const { folder } = (args.how ?? {}) as { folder?: string }
      if (folder && !path.startsWith(`${folder}/`)) {
        return []
      }
      const lines = text.split('\n')
      const line = lines.findIndex((l) => l.includes(String(args.query)))
      return line === -1 ? [] : [{ path, line: line + 1, text: lines[line]!.trim() }]
    }),
  files_read: (args) =>
    window.__files[String(args.path)] ?? (args.path === 'README.md' ? README : LOGIN_TS),
  files_save: (args) => {
    const path = String(args.path)
    const now = window.__files[path] ?? (path === 'README.md' ? README : LOGIN_TS)
    if (args.expected !== null && args.expected !== now) {
      throw { code: 'file.changed', message: '' }
    }
    window.__files[path] = String(args.text)
  },
  files_draft: () => null,
  files_blame: (args) =>
    args.path === 'src/login.ts'
      ? {
          commits: [
            {
              hash: 'a1b2c3d4e5',
              author: 'Ana',
              time: Date.now() - 3 * 86_400_000,
              summary: 'Limit login attempts'
            },
            { hash: '', author: 'Not Committed Yet', time: Date.now(), summary: '' }
          ],
          lines: [0, 0, 0, 0, 1, 0]
        }
      : null,
  files_format: () => null,
  files_keep_draft: () => null,
  drafts_list: () => [],
  drafts_save: () => null,
  drafts_kept: () => kept,
  drafts_keep: ({ projectId, text, files }) => {
    kept.unshift({ id: Date.now(), projectId, text, files, savedAt: Date.now() })
    return null
  },
  drafts_forget: ({ id }) => {
    kept.splice(
      kept.findIndex((d) => d.id === id),
      1
    )
    return null
  },
  // A 1×1 PNG, for the Markdown view's project image.
  files_read_image: () => Uint8Array.from(atob(PIXEL), (c) => c.charCodeAt(0)).buffer,
  // A tenth of a second of silence: 8 kHz, 8 bits, one channel.
  files_read_data: () => {
    const sound = new DataView(new ArrayBuffer(844))
    const word = (at: number, w: string) =>
      [...w].forEach((c, i) => sound.setUint8(at + i, c.charCodeAt(0)))
    word(0, 'RIFF')
    sound.setUint32(4, 836, true)
    word(8, 'WAVEfmt ')
    sound.setUint32(16, 16, true)
    sound.setUint16(20, 1, true)
    sound.setUint16(22, 1, true)
    sound.setUint32(24, 8000, true)
    sound.setUint32(28, 8000, true)
    sound.setUint16(32, 1, true)
    sound.setUint16(34, 8, true)
    word(36, 'data')
    sound.setUint32(40, 800, true)
    return sound.buffer
  },
  files_read_pdf: () => Uint8Array.from(atob(SPEC_PDF), (c) => c.charCodeAt(0)).buffer
}
