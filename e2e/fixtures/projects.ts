/** Mocked replies about projects: the list, the folder picker and the three ways to add one. */
import { account, project } from './data'

declare global {
  // Merges into the DOM's Window, which only an interface can do.
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    /** Extra projects the sidebar lists after the fixture one (set by a test before the app loads). */
    __moreProjects?: string[]
    /** A new install: no project and no chat yet (set by a test before the app loads). */
    __noProjects?: boolean
    /** The folder the Add project picker returns (set by a test; none = cancelled). */
    __pickFolder?: string
  }
}

/** A project that was just added, called like the end of `path`. */
const added = (path: string) => ({
  ...project,
  id: 'proj-new',
  name: path.split('/').pop(),
  path
})

/** What the backend answers. */
export const projectReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  projects_pick_folder: () => window.__pickFolder ?? null,
  projects_add: ({ path }) => added(String(path)),
  projects_clone: ({ parent, link }) => added(`${parent}/${String(link).split('/').pop()}`),
  projects_create: ({ parent, name }) => added(`${parent}/${name}`),
  accounts_add: ({ client, name }) => ({ ...account, id: 'acc-new', client, name }),
  projects_list: () => [
    ...(window.__noProjects ? [] : [project]),
    ...(window.__moreProjects ?? []).map((name, i) => ({
      ...project,
      id: `proj-${i + 2}`,
      name,
      path: `/projects/${name}`
    }))
  ]
}
