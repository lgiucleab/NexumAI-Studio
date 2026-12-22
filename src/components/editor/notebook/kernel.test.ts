/** A notebook's kernel: asking first, running in order, saving outputs, and letting go. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { KernelFrame, KernelStart, Python } from '../../../lib/api'

/** What the backend was asked, and what it answers. */
const back = vi.hoisted(() => ({
  asked: [] as unknown[][],
  start: [] as unknown[],
  say: [] as ((f: unknown) => void)[],
  pythons: [] as unknown[],
  install: async () => {}
}))
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    onmessage = () => {}
  }
}))
vi.mock('../../../lib/api', () => ({
  notebookPythons: async () => back.pythons,
  notebookStart: async (_t: unknown, _p: string, python: string, c: { onmessage: () => void }) => {
    back.asked.push(['start', python])
    back.say.push((f) => (c.onmessage as (f: unknown) => void)(f))
    return back.start.shift()
  },
  notebookSend: async (id: string, command: unknown) => void back.asked.push([id, command]),
  notebookStop: async (id: string) => void back.asked.push(['stop', id]),
  notebookInstall: async (python: string) => {
    back.asked.push(['install', python])
    return back.install()
  },
  notebookMakeEnv: async (_t: unknown, python: string) => {
    back.asked.push(['env', python])
    return { path: '/p/.venv/bin/python', name: '.venv', version: null, project: true }
  },
  filesRead: async () => '',
  filesDraft: async () => null,
  filesKeepDraft: async () => {}
}))

import { bufferKey, dropBuffer, useBuffers } from '../../../features/files/buffers'
import {
  cancel,
  choosePython,
  install,
  interrupt,
  restart,
  run,
  sessionOf,
  trust,
  useKernels
} from './kernel'
import { parseNotebook } from './notebook'

const target = { projectId: 'p1' }
const key = bufferKey(target, 'a.ipynb')
const python: Python = {
  path: '/usr/bin/python3',
  name: 'Python',
  version: '3.12.1',
  project: false
}
const file = (...sources: string[]) =>
  JSON.stringify({
    cells: sources.map((source, i) => ({ cell_type: 'code', id: `c${i}`, source, outputs: [] })),
    nbformat: 4,
    nbformat_minor: 5
  })
const text = () => useBuffers.getState().files[key]!.text
const cells = () => parseNotebook(text())!.cells
/** What was asked since the last look. */
const asked = () => back.asked.splice(0)
const flush = () => new Promise((r) => setTimeout(r))
const execute = (id: string, code: string) => [id, { op: 'execute', code }]
const say = (frame: KernelFrame) => back.say.at(-1)!(frame)
const print = (words: string): KernelFrame => ({
  type: 'output',
  kind: 'stream',
  content: { name: 'stdout', text: words }
})
const done = (status = 'ok', count = 1): KernelFrame => ({ type: 'done', status, count })
const ready = (id: string): KernelStart => ({ status: 'ready', id })

/** Opens a notebook with these cells. */
function open(...sources: string[]) {
  const t = file(...sources)
  useBuffers.setState({
    files: { [key]: { target, path: 'a.ipynb', disk: t, text: t, conflict: false, saving: false } }
  })
}

beforeEach(() => {
  localStorage.clear()
  useKernels.setState({}, true)
  Object.assign(back, { asked: [], start: [ready('k1')], say: [], pythons: [python] })
  back.install = async () => {}
  open('one', 'two', 'three')
})

test('nothing starts before the user trusts the notebook, and then it is not asked again', async () => {
  run(key, ['c0'])
  await flush()
  expect(asked()).toEqual([])
  expect(sessionOf(key).question).toEqual({ ask: 'trust' })
  cancel(key)
  expect(sessionOf(key).queue).toEqual([])

  run(key, ['c0'])
  trust(key)
  await flush()
  expect(asked()).toEqual([['start', python.path], execute('k1', 'one')])
  say(done())
  run(key, ['c1'])
  expect(asked()).toEqual([execute('k1', 'two')])
})

/** Opens a trusted notebook and runs these cells. */
async function start(...keys: string[]) {
  run(key, keys)
  trust(key)
  await flush()
  asked()
}

test('cells run in order with their code as it is then, and outputs go in the file', async () => {
  await start('c0', 'c1', 'c2')
  say(print('hi '))
  say(print('there'))
  expect(sessionOf(key).live.c0.outputs).toMatchObject([{ text: 'hi there' }])
  expect(cells()[0].outputs).toEqual([])
  useBuffers.setState((s) => ({
    files: { [key]: { ...s.files[key]!, text: text().replace('two', 'due') } }
  }))
  say(done('ok', 4))
  expect(cells()[0]).toMatchObject({
    count: 4,
    outputs: [{ output_type: 'stream', name: 'stdout', text: ['hi there'] }]
  })
  expect(sessionOf(key).live.c0).toBeUndefined()
  expect(asked()).toEqual([execute('k1', 'due')])
  // An error ends the run: the third cell stays as it was.
  say({ type: 'output', kind: 'error', content: { ename: 'E', evalue: 'x', traceback: [] } })
  say(done('error', 5))
  expect(cells()[1].outputs).toMatchObject([{ ename: 'E' }])
  expect([sessionOf(key).queue, asked()]).toEqual([[], []])
})

test('outputs too big for the file are shown but not saved', async () => {
  await start('c0')
  say(print('x'.repeat(1024 * 1024)))
  say(done())
  expect(cells()[0]).toMatchObject({ outputs: [], count: 1 })
  expect(sessionOf(key).live.c0).toMatchObject({ tooBig: true, count: 1 })
})

test('interrupting drops the cells that wait', async () => {
  await start('c0', 'c1')
  interrupt(key)
  expect(asked()).toEqual([['k1', { op: 'interrupt' }]])
  say(done('error'))
  expect([sessionOf(key).queue, asked()]).toEqual([[], []])
})

test('a kernel that dies says why, keeps what it had put out, and the next run starts another', async () => {
  await start('c0', 'c1')
  say(print('so far'))
  say({ type: 'exit', detail: 'Killed: 9' })
  expect(sessionOf(key)).toMatchObject({ state: 'off', error: 'Killed: 9', queue: [] })
  expect(cells()[0].outputs).toMatchObject([{ text: ['so far'] }])
  asked()
  back.start = [ready('k2')]
  run(key, ['c0'])
  await flush()
  expect(asked()).toEqual([['start', python.path], execute('k2', 'one')])
})

test('installing is asked, runs once, says why it failed, and then the cells run', async () => {
  back.start = [{ status: 'missing', managed: false }, ready('k1')]
  run(key, ['c0'])
  trust(key)
  await flush()
  expect(sessionOf(key).question).toMatchObject({ ask: 'install', managed: false })
  expect(asked()).toEqual([['start', python.path]])
  back.install = async () => {
    throw { code: 'notebook.install_failed', message: 'no network' }
  }
  await install(key)
  expect(sessionOf(key).question).toMatchObject({ busy: false, error: 'no network' })
  back.install = async () => {}
  asked()
  await Promise.all([install(key), install(key)])
  await flush()
  expect(asked()).toEqual([['install', python.path], ['start', python.path], execute('k1', 'one')])
})

test('a Python that takes no packages gets a .venv, which is then the one used', async () => {
  back.start = [{ status: 'missing', managed: true }, ready('k1')]
  run(key, ['c0'])
  trust(key)
  await flush()
  await install(key)
  await flush()
  expect(asked().map((a) => a[1])).toEqual([
    python.path,
    python.path,
    '/p/.venv/bin/python',
    { op: 'execute', code: 'one' }
  ])
})

test('cancelling an install that goes on runs nothing', async () => {
  back.start = [{ status: 'missing', managed: false }]
  run(key, ['c0'])
  trust(key)
  await flush()
  const installing = install(key)
  cancel(key)
  await installing
  await flush()
  expect(asked()).toEqual([
    ['start', python.path],
    ['install', python.path]
  ])
})

test('restarting twice keeps only the last kernel; closing the tab lets go of it', async () => {
  await start('c0')
  back.start = [ready('k2'), ready('k3')]
  restart(key)
  restart(key)
  await flush()
  expect(asked()).toEqual([
    ['stop', 'k1'],
    ['start', python.path],
    ['start', python.path],
    ['stop', 'k2']
  ])
  expect(sessionOf(key).id).toBe('k3')
  // What the first one still says is nobody's.
  back.say[0]({ type: 'exit', detail: 'late' })
  expect(sessionOf(key).error).toBeNull()
  dropBuffer(key)
  expect(asked()).toEqual([['stop', 'k3']])
  expect(useKernels.getState()).toEqual({})
})

test('another Python is remembered for this notebook', async () => {
  await start('c0')
  const other = { ...python, path: '/opt/python' }
  choosePython(key, other)
  expect(asked()).toEqual([['stop', 'k1']])
  useKernels.setState({}, true)
  back.start = [ready('k2')]
  run(key, ['c0'])
  await flush()
  expect(asked()[0]).toEqual(['start', '/opt/python'])
})
