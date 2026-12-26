/** Where the file paths in each terminal lead: to the files of the folder it works in. */
import { filesList, type GitTarget } from '../../lib/api'
import { ownPath } from '../../lib/place'
import type { PathTarget } from '../../lib/terminal/pathLinks'
import { folderOf, useApp } from '../../stores/app'
import { openAt } from '../files/open'

/** The chat a terminal was opened in, if any. */
export function chatOf(termKey: string): string | undefined {
  const [kind, id] = termKey.split(/:(.*)/)
  const tabs = Object.values(useApp.getState().terminalsByProject).flat()
  return kind === 'cli' ? id : tabs.find((tab) => tab.id === id)?.session
}

/** The folder a terminal works in: its chat's, or its project's. */
function placeOf(termKey: string): GitTarget | null {
  const sessionId = chatOf(termKey)
  if (sessionId) {
    return { sessionId }
  }
  const id = termKey.slice(termKey.indexOf(':') + 1)
  const { terminalsByProject, commands } = useApp.getState()
  const projectId =
    Object.entries(terminalsByProject).find(([, list]) => list.some((x) => x.id === id))?.[0] ??
    Object.values(commands)
      .flat()
      .find((c) => c.id === id)?.projectId
  return projectId ? { projectId } : null
}

/**
 * What the paths a terminal prints lead to.
 * shortcut: they count from the folder the terminal began in, so those printed after a `cd` are
 * no links; following the shell's own folder (OSC 7) would find them.
 */
export function pathTarget(termKey: string): PathTarget {
  return {
    root: () => {
      const target = placeOf(termKey)
      const root = target && folderOf(useApp.getState(), target)
      return root && ownPath(root)
    },
    exists: async (path) => {
      const target = placeOf(termKey)
      const cut = path.lastIndexOf('/')
      const list = target ? await filesList(target, path.slice(0, Math.max(cut, 0))) : []
      return list.some((f) => !f.isFolder && f.name === path.slice(cut + 1))
    },
    open: (path, line, column) => {
      const target = placeOf(termKey)
      if (target) {
        openAt(target, path, line, column)
      }
    }
  }
}
