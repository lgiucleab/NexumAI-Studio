/** Which quick command is being added or edited, and what the menus list. */
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { SavedCommand } from '../../lib/api'
import { useApp } from '../../stores/app'
import { terminals } from '../terminals/registry'

/** The dialog's state: closed, adding one (to `projectId`, else the active project), or changing `command`. */
export const useQuickDialog = create<{
  open: boolean
  command: SavedCommand | null
  projectId: string | null
}>()(() => ({ open: false, command: null, projectId: null }))

/** Opens the dialog, to change `command` or to add one (to `projectId`, else the active project). */
export function openQuickDialog(
  command: SavedCommand | null = null,
  projectId: string | null = null
) {
  useQuickDialog.setState({ open: true, command, projectId })
}

/** Types a command line into terminal `termKey`; a prompt opens its chat instead. */
export function runInTerminal(termKey: string, c: SavedCommand) {
  if (c.agent) {
    void useApp.getState().runCommand(c.id)
    return
  }
  void terminals.type(termKey, c.command, c.appendEnter)
  terminals.focus(termKey)
}

const NONE: SavedCommand[] = []

/** The active project's quick commands and every project's, with the project's name. */
export function useQuickCommands() {
  return useApp(
    useShallow((s) => ({
      project: s.projects.find((p) => p.id === s.activeProject)?.name ?? '',
      own: s.commands[s.activeProject ?? ''] ?? NONE,
      everywhere: s.activeProject ? (s.commands[''] ?? NONE) : NONE
    }))
  )
}
