/** What the terminal registry (`registry.ts`) keeps of each terminal, and what it hands over. */
import type { Channel } from '@tauri-apps/api/core'
import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal as XTerm } from '@xterm/xterm'
import { ptyResize, type PtyMessage } from '../../lib/api'
import type { TerminalAddons } from '../../lib/terminal/setup'

/** Starts a program in a PTY; returns its id. */
export type Opener = (cols: number, rows: number, ch: Channel<PtyMessage>) => Promise<string>

/** What a click on a terminal's link calls. */
export type LinkHandler = (event: MouseEvent, uri: string) => void

/** A terminal on its way to another window: its PTY (null once it ended) and what it shows. */
export type Released = {
  id: string | null
  running: boolean
  text: string
  cols: number
  rows: number
}

/** One terminal: its xterm, the element it draws in, and its PTY. */
export type Entry = {
  term: XTerm
  fit: FitAddon
  host: HTMLDivElement
  /** The PTY id once it opened; null before that and after it exited. */
  id: string | null
  running: boolean
  /** Set by `kill`: a PTY that finishes opening afterwards is killed at once. */
  killed: boolean
  observer: ResizeObserver | null
  /** Called once nothing more comes for this view, as the terminal moves to another window. */
  onMoved: (() => void) | null
  /** Resolves once the program has shown something (a shell: its prompt), or ended. */
  shown: Promise<void>
  /** Search and serialize, once `setupTerminal` has loaded them. */
  addons: TerminalAddons | null
}

/** Fits the terminal to its element and tells the PTY the new size. */
export function refit(e: Entry) {
  e.fit.fit()
  if (e.id) {
    void ptyResize(e.id, e.term.cols, e.term.rows)
  }
}
