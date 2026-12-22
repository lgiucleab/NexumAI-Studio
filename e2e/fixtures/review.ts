/** What git answers the Review screen: a comparison with a picture in it, refs and whole texts. */
const LOGIN = `import { hash } from './hash'

/** Signs a person in. */
export async function login(name: string, password: string) {
  return hash(password)
}

\t// The rest stays as it was.
export const logout = () => {}
`

/** A picture's bytes: a disc, orange before and teal now. */
const disc = (before: boolean) =>
  new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><circle cx="160" cy="100" r="${before ? 60 : 80}" fill="${before ? '#e08a5b' : '#2dd8d3'}"/></svg>`
  ).buffer

/** The replies. */
export const reviewReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  review_start: () => '3f9c1ab',
  review_refs: ({ query }) =>
    [
      { full: 'refs/remotes/origin/main', name: 'origin/main', kind: 'branch', subject: '' },
      { full: 'refs/tags/v0.3.0', name: 'v0.3.0', kind: 'tag', subject: '' },
      { full: '3f9c1ab', name: '3f9c1ab', kind: 'commit', subject: 'Add auth API' }
    ].filter((r) => `${r.name} ${r.subject}`.toLowerCase().includes(String(query))),
  review_files: () => [
    { path: 'src/login.ts', code: 'M' },
    { path: 'assets/logo.svg', code: 'M' }
  ],
  review_text: ({ path }) => (path === 'src/login.ts' ? LOGIN : null),
  review_picture: ({ before }) => disc(before === true)
}
