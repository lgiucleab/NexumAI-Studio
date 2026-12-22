/** Which quick command is being added or edited, and what the menus list. */
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { SavedCommand } from '../../lib/api'
import { useApp } from '../../stores/app'
import { terminals } from '../terminals/registry'

/** The dialog's state: closed, adding one, or changing `command`. */
export const useQuickDialog = create<{ open: boolean; command: SavedCommand | null }>()(() => ({
  open: false,
  command: null
}))

/** Opens the dialog, to change `command` or to add one. */
export function openQuickDialog(command: SavedCommand | null = null) {
  useQuickDialog.setState({ open: true, command })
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
