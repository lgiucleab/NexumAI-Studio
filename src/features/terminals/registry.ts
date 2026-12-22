/**
 * Terminal registry: every terminal Nexum runs (shells, saved commands, CLI
 * views) lives here, outside React. A pane only borrows a terminal's DOM
 * node, so moving a terminal between panes, changing the layout or switching
 * projects never restarts its program.
 */
import { Channel } from '@tauri-apps/api/core'
import type { FitAddon } from '@xterm/addon-fit'
import type { TerminalAddons } from '../../lib/terminal/setup'
import type { Terminal as XTerm } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import i18n from '../../i18n'
import { openLink, ptyKill, ptyResize, ptyWrite, type PtyMessage } from '../../lib/api'
import { base64ToBytes } from '../../lib/base64'
import { termImages } from './images'

/** Starts a program in a PTY; returns its id. */
export type Opener = (cols: number, rows: number, ch: Channel<PtyMessage>) => Promise<string>

/** One terminal: its xterm, the element it draws in, and its PTY. */
type Entry = {
  term: XTerm
  fit: FitAddon
  host: HTMLDivElement
  /** The PTY id once it opened; null before that and after it exited. */
  id: string | null
  running: boolean
  /** Set by `kill`: a PTY that finishes opening afterwards is killed at once. */
  killed: boolean
  observer: ResizeObserver | null
  /** Resolves once the program has shown something (a shell: its prompt), or ended. */
  shown: Promise<void>
  /** Search and serialize, once `setupTerminal` has loaded them. */
  addons: TerminalAddons | null
}

const entries = new Map<string, Entry>()
/** Called with (key, running, code); `code` only when the program exited by itself. */
type Listener = (key: string, running: boolean, code?: number | null) => void
const listeners = new Set<Listener>()
/** Link-click handlers of the views showing a terminal, by key. */
type LinkHandler = (event: MouseEvent, uri: string) => void
const linkHandlers = new Map<string, LinkHandler>()
/** Called with (key, text): a terminal's output, whole lines only (for the Browser's addresses). */
type Watcher = (key: string, text: string) => void
const watchers = new Set<Watcher>()
/** Panes that asked to show a key before it started; `start` attaches to them. */
const waiting = new Map<string, HTMLElement>()
let parking: HTMLDivElement | null = null

/**
 * Where detached terminals wait: off screen but laid out, so xterm keeps a
 * size to measure and output written meanwhile is not lost.
 */
function park(): HTMLDivElement {
  if (!parking) {
    parking = document.createElement('div')
    parking.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px'
    parking.setAttribute('aria-hidden', 'true')
    document.body.appendChild(parking)
  }
  return parking
}

/** Tells every subscriber that `key` started or stopped (with its exit code if it ended by itself). */
function notify(key: string, running: boolean, code?: number | null) {
  for (const fn of listeners) {
    fn(key, running, code)
  }
}

/** Fits the terminal to its element and tells the PTY the new size. */
function refit(e: Entry) {
  e.fit.fit()
  if (e.id) {
    void ptyResize(e.id, e.term.cols, e.term.rows)
  }
}

/**
 * Disposes a terminal's view (its PTY is handled by the caller). A pane that
 * was showing it waits for the key's next start.
 */
function dispose(key: string, e: Entry) {
  const pane = e.host.parentElement
  if (pane && pane !== parking) {
    waiting.set(key, pane)
  }
  e.observer?.disconnect()
  e.term.dispose()
  e.host.remove()
}

export const terminals = {
  /** Starts `key` once; a second start of a live key does nothing. An exited key starts afresh. */
  async start(key: string, open: Opener): Promise<void> {
    // xterm.js loads with the first terminal, not at startup. Awaited before
    // the check below, so two starts of one key still see each other.
    const [{ newXTerm }, { FitAddon }, { setupTerminal }] = await Promise.all([
      import('../../components/Terminal'),
      import('@xterm/addon-fit'),
      import('../../lib/terminal/setup')
    ])
    const old = entries.get(key)
    if (old?.running) {
      return
    }
    if (old) {
      dispose(key, old)
    }

    const term = newXTerm()
    const fit = new FitAddon()
    term.loadAddon(fit)
    const host = document.createElement('div')
    host.className = 'h-full w-full overflow-hidden p-2'
    park().appendChild(host)
    term.open(host)
    fit.fit()
    let show = () => {}
    const e: Entry = {
      shown: new Promise((resolve) => (show = resolve)),
      term,
      fit,
      host,
      id: null,
      running: true,
      killed: false,
      observer: null,
      addons: null
    }
    entries.set(key, e)
    // The extras load in the background; the shell starts without waiting for them.
    const onLink: LinkHandler = (event, uri) =>
      (linkHandlers.get(key) ?? ((_e, u) => void openLink(u)))(event, uri)
    void setupTerminal(term, { onLink }).then(
      (addons) => (e.addons = addons),
      (err) => console.warn('[terminal] addons failed to load:', err)
    )
    term.onData((data) => e.id && void ptyWrite(e.id, data))
    const pane = waiting.get(key)
    if (pane) {
      waiting.delete(key)
      terminals.attach(key, pane)
    }

    const channel = new Channel<PtyMessage>()
    // Streaming decode keeps a UTF-8 character split across chunks whole; `partial` is the unfinished line.
    const decoder = new TextDecoder()
    let partial = ''
    let printed = false
    channel.onmessage = (m) => {
      if (m.kind === 'data') {
        const bytes = base64ToBytes(m.data)
        // shortcut: a shell slower than this to finish its prompt gets the text early, as typed
        // ahead (it still runs); shell integration marks would tell exactly.
        if (!printed) {
          printed = true
          setTimeout(show, 150)
        }
        term.write(bytes)
        const text = partial + decoder.decode(bytes, { stream: true })
        const cut = text.lastIndexOf('\n') + 1
        // A program that never ends a line (a progress bar) must not grow this forever.
        partial = text.slice(cut).slice(-2000)
        if (cut > 0) {
          for (const fn of watchers) {
            fn(key, text.slice(0, cut))
          }
        }
        return
      }
      term.write(`\r\n${i18n.t('terminal.exited', { code: m.code ?? '?' })}\r\n`)
      e.id = null
      show()
      if (!e.running) {
        return
      }
      e.running = false
      // A PTY Nexum killed (closed terminal, Stop) didn't finish by itself.
      notify(key, false, e.killed ? undefined : (m.code ?? null))
    }
    notify(key, true)
    try {
      const id = await open(term.cols, term.rows, channel)
      if (e.killed) {
        return void ptyKill(id)
      }
      e.id = id
    } catch (err) {
      term.write(
        `${i18n.t('terminal.failed')}: ${i18n.t(`errors.${(err as { code: string }).code}`)}\r\n`
      )
      if (e.running && !e.killed) {
        e.running = false
        notify(key, false)
      }
    }
  },

  /** Shows the terminal inside `el` (moves the xterm DOM node; the PTY keeps running). */
  attach(key: string, el: HTMLElement): void {
    const e = entries.get(key)
    if (!e) {
      return void waiting.set(key, el)
    }
    e.observer?.disconnect()
    el.appendChild(e.host)
    refit(e)
    e.observer = new ResizeObserver(() => refit(e))
    e.observer.observe(el)
    // A terminal can be ready late: it must not take the keyboard from a menu opened meanwhile,
    // which would close it.
    if (
      !document.querySelector('[role="menu"][data-state="open"],[role="dialog"][data-state="open"]')
    ) {
      e.term.focus()
    }
  },

  /** Takes the terminal off screen without stopping it. */
  detach(key: string): void {
    const e = entries.get(key)
    if (!e) {
      return void waiting.delete(key)
    }
    e.observer?.disconnect()
    e.observer = null
    park().appendChild(e.host)
  },

  /** Kills the PTY and forgets the terminal. */
  async kill(key: string): Promise<void> {
    const e = entries.get(key)
    if (!e) {
      return
    }
    entries.delete(key)
    e.killed = true
    const wasRunning = e.running
    e.running = false
    dispose(key, e)
    termImages.clear(key)
    if (wasRunning) {
      notify(key, false)
    }
    if (e.id) {
      await ptyKill(e.id)
    }
  },

  /** Types `text` at the prompt as a paste (bracketed when the program asked for that). */
  paste(key: string, text: string): void {
    entries.get(key)?.term.paste(text)
  },

  /** Types a command at the prompt, once a terminal just started shows one; `enter` runs it. */
  async type(key: string, text: string, enter: boolean): Promise<void> {
    const e = entries.get(key)
    await e?.shown
    if (!e?.id || e.killed) {
      return
    }
    e.term.paste(text)
    if (enter) {
      e.term.input('\r')
    }
  },

  /** Resets the terminal's modes and screen (Reset Terminal); the program keeps running. */
  reset(key: string): void {
    entries.get(key)?.term.reset()
  },

  /** Clears the scrollback, keeping the prompt line (Clear Screen). */
  clear(key: string): void {
    entries.get(key)?.term.clear()
  },

  /** Selects everything in the buffer. */
  selectAll(key: string): void {
    entries.get(key)?.term.selectAll()
  },

  /** The selected text, or ''. */
  selection(key: string): string {
    return entries.get(key)?.term.getSelection() ?? ''
  },

  /** Gives the terminal the keyboard. */
  focus(key: string): void {
    entries.get(key)?.term.focus()
  },

  /** The terminal's search addon, once its addons have loaded. */
  search(key: string): TerminalAddons['search'] | null {
    return entries.get(key)?.addons?.search ?? null
  },

  /** Routes `key`'s link clicks to `fn` (the view showing it). Returns the unsubscribe. */
  onLink(key: string, fn: LinkHandler): () => void {
    linkHandlers.set(key, fn)
    return () => {
      if (linkHandlers.get(key) === fn) {
        linkHandlers.delete(key)
      }
    }
  },

  isRunning(key: string): boolean {
    return entries.get(key)?.running ?? false
  },

  /** Called with (key, text) for each run of whole output lines. Returns the unsubscribe. */
  watch(fn: Watcher): () => void {
    watchers.add(fn)
    return () => watchers.delete(fn)
  },

  /** Called with (key, running) whenever a PTY starts or exits. Returns the unsubscribe. */
  subscribe(fn: Listener): () => void {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
}
