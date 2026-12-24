/** What settings search finds on Code and terminal; apart from the others for the file's length. */
import type { SettingEntry } from './entries'

/** The page's searchable rows, in the order they show. */
export const CODE_ENTRIES: SettingEntry[] = [
  {
    id: 'editor',
    title: 'settings.editor.title',
    description: 'settings.editor.body',
    keywords: ['vscode', 'cursor', 'zed', 'open in']
  },
  {
    id: 'autosave',
    title: 'settings.editor.autosave',
    description: 'settings.editor.autosaveBody',
    keywords: ['save', 'typing', 'file']
  },
  {
    id: 'wordWrap',
    title: 'settings.editor.wordWrap',
    description: 'settings.editor.wordWrapBody',
    keywords: ['lines', 'long']
  },
  { id: 'format', title: 'settings.editor.format', keywords: ['prettier', 'on save'] },
  {
    id: 'vim',
    title: 'settings.editor.vim',
    description: 'settings.editor.vimBody',
    keywords: ['keybindings', 'vi', 'modal']
  },
  {
    id: 'blame',
    title: 'settings.editor.blame',
    description: 'settings.editor.blameBody',
    keywords: ['git', 'author', 'commit']
  },
  {
    id: 'shellHistory',
    title: 'settings.terminal.history',
    description: 'settings.terminal.historyDescription',
    keywords: ['zsh', 'bash', 'fish', 'commands']
  },
  {
    id: 'cleanup-merged',
    title: 'cleanup.rule.merged',
    description: 'cleanup.rule.mergedHint',
    keywords: ['delete', 'disk space', 'auto']
  },
  { id: 'cleanup-unchanged', title: 'cleanup.rule.unchanged' },
  { id: 'cleanup-inactive', title: 'cleanup.rule.inactive', keywords: ['idle', 'old'] },
  {
    id: 'cleanup-ignored',
    title: 'cleanup.ignored',
    description: 'cleanup.ignoredHint',
    keywords: ['gitignore', 'env']
  }
]
