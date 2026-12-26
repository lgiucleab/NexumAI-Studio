/**
 * Runs notebooks: one kernel per open notebook, from its first run until its last tab closes.
 * It lives outside the views, so a cell goes on running while another tab is in front, and its
 * outputs are saved in the file when it ends. Code runs only after the user said yes for that
 * notebook on this device, and nothing is installed without their click.
 */
import { Channel } from '@tauri-apps/api/core'
import { create } from 'zustand'
import {
  bufferKey,
  editBuffer,
  useBuffers,
  whenDropped,
  type FileBuffer
} from '../../../features/files/buffers'
import * as api from '../../../lib/api'
import type { ApiError, GitTarget, KernelFrame, Python } from '../../../lib/api'
import i18n from '../../../i18n'
import { errorText } from '../../../lib/toast'
import { byPlace, isRecord, parseNotebook, setCell, type Output } from './notebook'
import { applyOutput, stored, type Live } from './outputs'

/** The largest file that can be saved (`MAX_PREVIEW` in `files.rs`). */
const MAX_FILE = 1024 * 1024

/** What the user is asked before cells can run. */
export type Question =
  | { ask: 'trust' }
  /** `ipykernel` is missing; `managed` when only an environment of its own can have it. */
  | { ask: 'install'; managed: boolean; busy: boolean; error?: string }

/** A notebook's kernel, and what it is doing. */
export type Session = {
  state: 'off' | 'starting' | 'on'
  /** The running kernel's id. */
  id: string | null
  python: Python | null
  /** The cells to run, by key; the first one is running once the kernel is on. */
  queue: string[]
  /** Outputs that aren't in the file: of the cell that runs, or too big to save. */
  live: Record<string, Live & { count: number | null; tooBig?: boolean }>
  question: Question | null
  /** Why the kernel didn't start, or died. */
  error: string | null
}

const NEW: Session = {
  state: 'off',
  id: null,
  python: null,
  queue: [],
  live: {},
  question: null,
  error: null
}

/** The sessions, by the open file's key. */
export const useKernels = create<Record<string, Session>>()(() => ({}))

/** A notebook's session as it is now. */
export const sessionOf = (key: string): Session => useKernels.getState()[key] ?? NEW

/** The hook for a notebook's session. */
export const useSession = (key: string): Session => useKernels((s) => s[key] ?? NEW)

/** Changes a session. */
const patch = (key: string, change: Partial<Session>) =>
  useKernels.setState((s) => ({ [key]: { ...(s[key] ?? NEW), ...change } }))

const KEPT = 'nexum.notebooks'
/** What is kept on this device about a notebook. */
type Kept = { trusted?: boolean; python?: Python }

/** Everything kept; anything of another shape counts as nothing. */
function allKept(): Record<string, Kept> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEPT) ?? '{}')
    return isRecord(v) ? (v as Record<string, Kept>) : {}
  } catch {
    return {}
  }
}

/** Keeps something about a notebook. */
function keep(key: string, change: Kept) {
  const all = allKept()
  localStorage.setItem(KEPT, JSON.stringify({ ...all, [key]: { ...all[key], ...change } }))
}

/** The open file of a notebook. */
const fileOf = (key: string): FileBuffer | undefined => useBuffers.getState().files[key]

/** Reads the Pythons to choose from, and settles on one: the one chosen before, or the first. */
export async function findPythons(target: GitTarget, path: string): Promise<Python[]> {
  const key = bufferKey(target, path)
  const found = await api.notebookPythons(target, path)
  const before = allKept()[key]?.python
  const list = before && !found.some((p) => p.path === before.path) ? [...found, before] : found
  if (!sessionOf(key).python && list.length) {
    patch(key, { python: list.find((p) => p.path === before?.path) ?? list[0] })
  }
  return list
}

/** Takes another Python; the kernel that ran goes, with its variables. */
export function choosePython(key: string, python: Python) {
  const { queue, question } = sessionOf(key)
  stop(key)
  keep(key, { python })
  patch(key, { python, error: null })
  // Chosen while cells waited for one that could run them: they go on.
  if (question?.ask === 'install') {
    run(key, queue)
  }
}

/** Runs cells in order, after those already waiting. */
export function run(key: string, cells: string[]) {
  const { queue, state } = sessionOf(key)
  const next = [...queue, ...cells.filter((c) => !queue.includes(c))]
  if (!next.length) {
    return
  }
  patch(key, { queue: next, error: null })
  if (!allKept()[key]?.trusted) {
    patch(key, { question: { ask: 'trust' } })
  } else if (state === 'off') {
    void start(key)
  } else if (state === 'on' && !queue.length) {
    execute(key)
  }
}

/** The user lets this notebook run code on this device. */
export function trust(key: string) {
  keep(key, { trusted: true })
  patch(key, { question: null })
  run(key, sessionOf(key).queue)
}

/** The user wants none of it: nothing runs. */
export const cancel = (key: string) => patch(key, { question: null, queue: [] })

/** Counts each notebook's starts, so one that was overtaken knows. */
const starts = new Map<string, number>()
const nextStart = (key: string) => {
  const n = (starts.get(key) ?? 0) + 1
  starts.set(key, n)
  return n
}

/** Starts the kernel, then the first cell that waits. */
async function start(key: string): Promise<void> {
  const file = fileOf(key)
  if (!file) {
    return
  }
  patch(key, { state: 'starting' })
  const mine = nextStart(key)
  /** Whether this start still counts: the tab may close, or another Python be chosen. */
  const current = () => starts.get(key) === mine
  try {
    if (!sessionOf(key).python) {
      await findPythons(file.target, file.path)
    }
    if (!current()) {
      return
    }
    const { python } = sessionOf(key)
    if (!python) {
      patch(key, { state: 'off', queue: [], error: i18n.t('notebook.noPython') })
      return
    }
    const channel = new Channel<KernelFrame>()
    let id = ''
    /** What it said before its id was known: at most that it died. */
    const early: KernelFrame[] = []
    channel.onmessage = (frame) => {
      if (!id) {
        early.push(frame)
      } else if (sessionOf(key).id === id) {
        // What a kernel that was let go still says is nobody's.
        hear(key, frame)
      }
    }
    const started = await api.notebookStart(file.target, file.path, python.path, channel)
    if (!current()) {
      if (started.status === 'ready') {
        void api.notebookStop(started.id)
      }
      return
    }
    if (started.status === 'missing') {
      const question = { ask: 'install' as const, managed: started.managed, busy: false }
      patch(key, { state: 'off', question })
    } else if (started.status === 'failed') {
      patch(key, { state: 'off', queue: [], error: started.detail || i18n.t('notebook.died') })
    } else {
      ;({ id } = started)
      patch(key, { state: 'on', id })
      execute(key)
      early.forEach((frame) => hear(key, frame))
    }
  } catch (e) {
    if (current()) {
      patch(key, { state: 'off', queue: [], error: errorText(e as ApiError) })
    }
  }
}

/** Installs what is missing, in the chosen Python or in a `.venv` made for it, and goes on. */
export async function install(key: string): Promise<void> {
  const { python, question } = sessionOf(key)
  const file = fileOf(key)
  if (!python || !file || question?.ask !== 'install' || question.busy) {
    return
  }
  const asked = { ...question, busy: true, error: undefined }
  patch(key, { question: asked })
  /** Cancelled meanwhile: what was installed stays, and nothing runs. */
  const waits = () => useKernels.getState()[key]?.question === asked
  try {
    const next = question.managed ? await api.notebookMakeEnv(file.target, python.path) : python
    if (!question.managed) {
      await api.notebookInstall(python.path)
    }
    if (waits()) {
      choosePython(key, next)
    }
  } catch (e) {
    if (waits()) {
      patch(key, { question: { ...asked, busy: false, error: (e as ApiError).message } })
    }
  }
}

/** Runs the cell that is first in line, with its code as it is now. */
function execute(key: string) {
  const { id, queue } = sessionOf(key)
  const file = fileOf(key)
  const cell = parseNotebook(file?.text ?? '')?.cells.find((c) => c.key === queue[0])
  if (!id || !queue.length) {
    return
  }
  if (cell?.kind !== 'code' || !cell.source.trim()) {
    // Deleted, or nothing to run.
    patch(key, { queue: queue.slice(1) })
    execute(key)
    return
  }
  setLive(key, cell.key, { outputs: [], clearNext: false, count: null })
  void api.notebookSend(id, { op: 'execute', code: cell.source })
}

/** Keeps a cell's outputs apart from the file, or lets go of them. */
function setLive(key: string, cell: string, live: Session['live'][string] | null) {
  const { [cell]: _before, ...rest } = sessionOf(key).live
  patch(key, { live: live ? { ...rest, [cell]: live } : rest })
}

/** Takes what the kernel says. */
function hear(key: string, frame: KernelFrame) {
  const { queue, live } = sessionOf(key)
  const cell = queue[0]
  if (frame.type === 'output') {
    if (cell && live[cell] && isRecord(frame.content)) {
      setLive(key, cell, {
        ...live[cell],
        ...applyOutput(live[cell], frame.kind, frame.content as Output)
      })
    }
    return
  }
  if (cell) {
    save(key, cell, frame.type === 'done' ? frame.count : null)
  }
  if (frame.type === 'exit') {
    const { id } = sessionOf(key)
    patch(key, {
      state: 'off',
      id: null,
      queue: [],
      error: frame.detail || i18n.t('notebook.died')
    })
    if (id) {
      void api.notebookStop(id)
    }
    return
  }
  // An error ends the run, as in Jupyter: what follows counts on it.
  patch(key, { queue: frame.status === 'ok' ? queue.slice(1) : [] })
  execute(key)
}

/** Puts a cell's outputs in the file; those that would make it too big to save stay out. */
function save(key: string, cell: string, count: number | null) {
  const file = fileOf(key)
  const live = sessionOf(key).live[cell]
  const i = parseNotebook(file?.text ?? '')?.cells.findIndex((c) => c.key === cell) ?? -1
  if (!file || !live || i < 0) {
    setLive(key, cell, null)
    return
  }
  const text = setCell(file.text, i, { outputs: stored(live.outputs), count })
  const fits = new TextEncoder().encode(text).length <= MAX_FILE
  editBuffer(key, fits ? text : setCell(file.text, i, { outputs: [], count }))
  setLive(key, cell, fits ? null : { ...live, count, tooBig: true })
}

/** Stops the running cell; those that wait are not run. */
export function interrupt(key: string) {
  const { id, queue } = sessionOf(key)
  if (id && queue.length) {
    patch(key, { queue: queue.slice(0, 1) })
    void api.notebookSend(id, { op: 'interrupt' })
  }
}

/** Closes the kernel, if one runs; what the running cell had put out is saved. */
function stop(key: string) {
  const { id, queue } = sessionOf(key)
  nextStart(key)
  if (id) {
    if (queue[0]) {
      save(key, queue[0], null)
    }
    void api.notebookStop(id)
  }
  patch(key, { state: 'off', id: null, queue: [], question: null })
}

/** Closes the kernel and starts a new one, without the old one's variables. */
export function restart(key: string) {
  stop(key)
  patch(key, { error: null })
  void start(key)
}

/** Forgets the outputs that aren't in the file, but for the cell that runs. */
export function clearLive(key: string, cells: string[]) {
  const { queue } = sessionOf(key)
  cells.filter((c) => c !== queue[0]).forEach((c) => setLive(key, c, null))
}

/** Whether cells may be moved, added or removed: not while a run counts on their places. */
export const canRearrange = (s: Session, cells: { key: string }[]) =>
  !s.queue.length || !cells.some((c) => byPlace(c.key))

// shortcut: renaming a notebook closes its kernel too; move the session along if that is missed.
whenDropped((key) => {
  nextStart(key)
  const { id } = sessionOf(key)
  if (id) {
    void api.notebookStop(id)
  }
  useKernels.setState((all) => {
    const { [key]: _gone, ...rest } = all
    return rest
  }, true)
})
