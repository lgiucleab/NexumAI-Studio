/**
 * Vim's keys in the code editor (Phase 4 §6.5.3), loaded when someone turns them on.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { editor } from 'monaco-editor'
import { StatusBar, VimMode } from 'monaco-vim'

/** Turns them on, with the mode and what is typed shown in `status`; returns how to turn them off. */
export function attachVim(
  ed: editor.IStandaloneCodeEditor,
  status: HTMLElement,
  save: () => void
): () => void {
  // Not monaco-vim's own start: that takes the focus back when it ends, even from another pane.
  const bar = new StatusBar(status, ed)
  const vim = Object.assign(new VimMode(ed), { save })
  const detach = () => {
    vim.dispose()
    bar.toggleVisibility(false)
    bar.clear()
  }
  let typed = ''
  /** Shows the keys of a command that isn't finished. */
  const show = (keys: string) => {
    typed = keys
    bar.setKeyBuffer(keys)
  }
  vim.setStatusBar(bar)
  vim.on('vim-keypress', (key: string) =>
    show([':', '/', '?', '<Esc>'].includes(key) ? '' : typed + key)
  )
  vim.on('vim-command-done', () => show(''))
  vim.on('vim-mode-change', bar.setMode.bind(bar))
  bar.toggleVisibility(true)
  try {
    vim.attach()
    return detach
  } catch (error) {
    detach()
    throw error
  }
}
