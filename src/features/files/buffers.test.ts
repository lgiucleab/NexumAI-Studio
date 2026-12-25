/** Tests for the open files' text: autosave, changes on disk, kept drafts and closing tabs. */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'

/** What the project's files hold; a missing one is gone. */
let disk: Record<string, string> = {}
let drafts: Record<string, { text: string; base: string }> = {}
/** Set to make a save fail with this code. */
let refuse: string | null = null
/** Set to make a save take until this resolves. */
let hold: Promise<void> | null = null
const gone = { code: 'command.bad_path', message: '' }
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  filesRead: async (_t: unknown, path: string) => {
    if (disk[path] === undefined) {
      throw gone
    }
    return disk[path]
  },
  filesSave: async (_t: unknown, path: string, text: string, expected: string | null) => {
    await hold
    if (refuse) {
      throw { code: refuse, message: '' }
    }
    if (expected !== null && disk[path] !== expected) {
      throw { code: 'file.changed', message: '' }
    }
    disk[path] = text
  },
  filesFormat: async (_t: unknown, _p: string, text: string) => format(text),
  filesDraft: async (_t: unknown, path: string) => drafts[path] ?? null,
  filesKeepDraft: async (_t: unknown, path: string, d: { text: string; base: string } | null) => {
    if (d) {
      drafts[path] = d
    } else {
      delete drafts[path]
    }
  },
  layoutsSave: async () => {},
  gitStatus: async () => null
}))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { useApp, initialState } = await import('../../stores/app')
const { allTabs, tabKey } = await import('../../stores/layout')
const b = await import('./buffers')
const closing = await import('./closing')
const { setEditorPrefs } = await import('../../lib/editor-prefs')

const target = { projectId: 'p1' }
const key = b.bufferKey(target, 'a.ts')
const file = () => b.useBuffers.getState().files[key]!
let stop = () => {}
let format: (text: string) => string | null | Promise<string | null>

beforeEach(async () => {
  vi.useFakeTimers()
  disk = { 'a.ts': 'one', 'b.ts': 'b' }
  drafts = {}
  refuse = null
  format = () => null
  localStorage.clear()
  setEditorPrefs({ autosave: true })
  b.useBuffers.setState({ files: {}, closing: null })
  useApp.setState({ ...initialState, activeProject: 'p1' })
  stop = closing.startBuffers()
  useApp.getState().openPreview(target, 'a.ts')
  await b.openBuffer(target, 'a.ts')
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

/** The paths of the open tabs. */
const tabs = () =>
  Object.values(useApp.getState().layouts).flatMap((l) =>
    allTabs(l).flatMap((t) => (t.kind === 'preview' ? [t.path] : []))
  )
/** Closes the tab on a.ts, as its × does. */
async function close() {
  const tab = Object.values(useApp.getState().layouts)
    .flatMap(allTabs)
    .find((t) => t.kind === 'preview' && t.path === 'a.ts')!
  useApp.getState().closeTab(tabKey(tab))
  await vi.advanceTimersByTimeAsync(0)
}

test('text is saved one second after the typing stops', async () => {
  b.editBuffer(key, 'tw')
  await vi.advanceTimersByTimeAsync(600)
  b.editBuffer(key, 'two')
  await vi.advanceTimersByTimeAsync(600)
  expect(disk['a.ts']).toBe('one')
  await vi.advanceTimersByTimeAsync(400)
  expect(disk['a.ts']).toBe('two')
  expect(b.unsaved(file())).toBe(false)
})

test('typing during a save is saved after it', async () => {
  b.editBuffer(key, 'two')
  let done = () => {}
  hold = new Promise((resolve) => (done = resolve))
  const saving = b.saveBuffer(key)
  await vi.advanceTimersByTimeAsync(0)
  b.editBuffer(key, 'three')
  hold = null
  done()
  expect(await saving).toBe(false)
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  expect(disk['a.ts']).toBe('three')
})

test("an agent's change under unsaved text is never written over by itself", async () => {
  b.editBuffer(key, 'mine')
  disk['a.ts'] = 'agent'
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  expect(disk['a.ts']).toBe('agent')
  expect(file()).toMatchObject({ text: 'mine', conflict: true })
  // More typing doesn't save either, but it is kept.
  b.editBuffer(key, 'mine 2')
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  expect(disk['a.ts']).toBe('agent')
  expect(drafts['a.ts']?.text).toBe('mine 2')
  expect(await b.saveBuffer(key, true)).toBe(true)
  expect(disk['a.ts']).toBe('mine 2')
  await vi.advanceTimersByTimeAsync(0)
  expect(drafts).toEqual({})
})

test('a tab without unsaved text follows the file', async () => {
  disk['a.ts'] = 'agent'
  await b.checkDisk(key)
  expect(file()).toMatchObject({ text: 'agent', disk: 'agent', conflict: false })
  b.editBuffer(key, 'mine')
  disk['a.ts'] = 'agent 2'
  await b.checkDisk(key)
  expect(file()).toMatchObject({ text: 'mine', conflict: true })
})

test('Reload takes the text on disk; Keep my edits replaces it with the next save', async () => {
  b.editBuffer(key, 'mine')
  disk['a.ts'] = 'agent'
  await b.checkDisk(key)
  await b.keepEdits(key)
  expect(disk['a.ts']).toBe('agent')
  b.editBuffer(key, 'mine 2')
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  expect(disk['a.ts']).toBe('mine 2')
  b.editBuffer(key, 'mine 3')
  disk['a.ts'] = 'agent 2'
  await b.checkDisk(key)
  await b.reloadBuffer(key)
  expect(file()).toMatchObject({ text: 'agent 2', conflict: false })
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  expect(disk['a.ts']).toBe('agent 2')
})

test('a deleted file keeps its text, and comes back only when asked', async () => {
  delete disk['a.ts']
  await b.checkDisk(key)
  expect(file()).toMatchObject({ text: 'one', disk: null, conflict: true })
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  expect(disk['a.ts']).toBeUndefined()
  await b.saveBuffer(key, true)
  expect(disk['a.ts']).toBe('one')
})

test('text that could not be saved is there again after a restart', async () => {
  refuse = 'file.failed'
  b.editBuffer(key, 'mine')
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  expect(drafts['a.ts']).toEqual({ text: 'mine', base: 'one' })
  refuse = null
  b.useBuffers.setState({ files: {} })
  disk['a.ts'] = 'agent'
  await b.openBuffer(target, 'a.ts')
  expect(file()).toMatchObject({ text: 'mine', disk: 'agent', conflict: true })
})

test('closing a tab saves first; with a conflict it asks', async () => {
  b.editBuffer(key, 'two')
  await close()
  expect(disk['a.ts']).toBe('two')
  expect(tabs()).toEqual([])
  expect(file()).toBeUndefined()

  useApp.getState().openPreview(target, 'a.ts')
  await b.openBuffer(target, 'a.ts')
  b.editBuffer(key, 'mine')
  disk['a.ts'] = 'agent'
  await close()
  expect(tabs()).toEqual(['a.ts'])
  expect(b.useBuffers.getState().closing).toMatchObject({ key })
  await closing.answerClose('cancel')
  expect(tabs()).toEqual(['a.ts'])
  await close()
  await closing.answerClose('discard')
  expect(tabs()).toEqual([])
  expect(disk['a.ts']).toBe('agent')
  expect(drafts).toEqual({})
})

test('without autosave nothing is written until the user saves', async () => {
  setEditorPrefs({ autosave: false })
  b.editBuffer(key, 'two')
  window.dispatchEvent(new Event('blur'))
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  expect(disk['a.ts']).toBe('one')
  expect(drafts['a.ts']?.text).toBe('two')
  await close()
  expect(tabs()).toEqual(['a.ts'])
  await closing.answerClose('save')
  expect(disk['a.ts']).toBe('two')
  expect(tabs()).toEqual([])
})

test('a save formats the text, unless it fails or more was typed meanwhile', async () => {
  await b.openBuffer(target, 'a.ts')
  format = (text) => text.toUpperCase()
  b.editBuffer(key, 'two')
  expect(await b.saveBuffer(key)).toBe(true)
  expect([disk['a.ts'], file().text]).toEqual(['TWO', 'TWO'])

  format = () => Promise.reject({ code: 'file.format', message: 'broken' })
  b.editBuffer(key, 'three')
  expect(await b.saveBuffer(key)).toBe(true)
  expect([disk['a.ts'], file().text]).toEqual(['three', 'three'])

  // Typed while the formatter ran: nothing typed is replaced.
  format = (text) => {
    b.editBuffer(key, 'four five')
    return text.toUpperCase()
  }
  b.editBuffer(key, 'four')
  await b.saveBuffer(key)
  expect([disk['a.ts'], file().text]).toEqual(['four', 'four five'])
})

test('a renamed file keeps its unsaved text, its draft and its tab', async () => {
  setEditorPrefs({ autosave: false })
  b.editBuffer(key, 'typed')
  await vi.advanceTimersByTimeAsync(1000)
  expect(drafts['a.ts']).toEqual({ text: 'typed', base: 'one' })
  const rename = async () => {
    disk['c.ts'] = disk['a.ts']!
    delete disk['a.ts']
    // The editor looks at the old name meanwhile, and finds nothing.
    await b.checkDisk(key)
  }
  await b.moveBuffers([[key, 'c.ts']], rename, () =>
    useApp.getState().moveFiles(target, 'a.ts', 'c.ts')
  )
  await vi.advanceTimersByTimeAsync(1000)
  const moved = b.useBuffers.getState().files[b.bufferKey(target, 'c.ts')]!
  expect(moved).toMatchObject({ path: 'c.ts', text: 'typed', disk: 'one', conflict: false })
  expect(file()).toBeUndefined()
  expect(tabs()).toEqual(['c.ts'])
  expect(drafts).toEqual({ 'c.ts': { text: 'typed', base: 'one' } })
})

test('a rename that fails changes nothing, and the text is still saved', async () => {
  b.editBuffer(key, 'typed')
  const failing = b.moveBuffers(
    [[key, 'b.ts']],
    () => Promise.reject(gone),
    () => {}
  )
  await expect(failing).rejects.toBe(gone)
  await vi.advanceTimersByTimeAsync(1000)
  expect(disk['a.ts']).toBe('typed')
  expect(tabs()).toEqual(['a.ts'])
})

test('a deleted file that returns with other text offers it, also after a restart', async () => {
  delete disk['a.ts']
  await b.checkDisk(key)
  disk['a.ts'] = 'agent 2'
  await b.checkDisk(key)
  expect(file()).toMatchObject({ text: 'one', disk: 'agent 2', conflict: true })
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  b.editBuffer(key, 'one more')
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  b.useBuffers.setState({ files: {} })
  await b.openBuffer(target, 'a.ts')
  expect(file().conflict).toBe(true)
  await vi.advanceTimersByTimeAsync(b.AUTOSAVE_MS)
  expect(disk['a.ts']).toBe('agent 2')
})

test("saving while closing never replaces a version the user hasn't been told of", async () => {
  setEditorPrefs({ autosave: false })
  b.editBuffer(key, 'mine')
  disk['a.ts'] = 'agent'
  useApp.getState().openPreview(target, 'b.ts')
  const aTab = tabKey(allTabs(useApp.getState().layouts.p1)[0])
  useApp.getState().closeTab(aTab)
  await closing.answerClose('save')
  expect(disk['a.ts']).toBe('agent')
  expect(file()).toMatchObject({ text: 'mine', conflict: true })
  // Its tab is shown, with the warning.
  const [group] = Object.values(useApp.getState().layouts.p1.groups)
  expect(group.active).toBe(aTab)
  useApp.getState().closeTab(aTab)
  await closing.answerClose('save')
  expect(disk['a.ts']).toBe('mine')
})
