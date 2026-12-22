/** Notebooks for the mocked backend: two Pythons, and a kernel that knows a few lines of code. */
import type { KernelCommand, KernelFrame, Python } from '../../src/lib/api'

const PYTHONS: Python[] = [
  { path: '/tmp/demo-app/.venv/bin/python', name: '.venv', version: '3.12.4', project: true },
  { path: '/usr/bin/python3', name: 'Python', version: '3.9.6', project: false }
]
/** The Pythons that have `ipykernel`. */
const ready = new Set(['/usr/bin/python3'])

/** The running kernel: how it talks to the page, and its count of cells. */
let kernel: { id: string; channel: number; index: number; count: number } | null = null
let starts = 0

/** What the page hears next. */
function say(frame: KernelFrame) {
  const to = kernel
  if (to) {
    const index = to.index++
    setTimeout(() => window.__TAURI_INTERNALS__.runCallback(to.channel, { index, message: frame }))
  }
}

const output = (kind: string, content: Record<string, unknown>) =>
  say({ type: 'output', kind, content } as KernelFrame)
const done = (status: string) => say({ type: 'done', status, count: kernel?.count ?? null })

const TABLE =
  '<style scoped>td { color: red }</style><script>window.__hacked = 1</script><table border="1" class="dataframe" onclick="window.__hacked = 1"><thead><tr><th></th><th>plan</th><th>logins</th></tr></thead><tbody><tr><th>0</th><td>pro</td><td>61</td></tr><tr><th>1</th><td>free</td><td>7</td></tr></tbody></table>'

/** Runs a cell: prints, shows a table, fails, or goes on until it is interrupted. */
function execute(code: string) {
  kernel!.count += 1
  if (code.includes('while True')) {
    output('stream', { name: 'stdout', text: 'working\n' })
    return
  }
  const printed = /print\("(.*)"\)/.exec(code)?.[1]
  if (printed) {
    output('stream', { name: 'stdout', text: `${printed}\n` })
  }
  if (code.includes('groupby')) {
    const data = { 'text/html': [TABLE], 'text/plain': ['   plan  logins'] }
    output('execute_result', { data, metadata: {}, execution_count: kernel!.count })
  }
  if (code.includes('raise')) {
    const traceback = ['\u001b[0;31mValueError\u001b[0m: no']
    output('error', { ename: 'ValueError', evalue: 'no', traceback })
    done('error')
    return
  }
  done('ok')
}

/** The commands about notebooks, by name. */
export const notebookReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  notebook_pythons: () => PYTHONS,
  notebook_install: ({ python }) => {
    ready.add(String(python))
    return null
  },
  notebook_start: ({ python, onFrame }) => {
    if (!ready.has(String(python))) {
      return { status: 'missing', managed: false }
    }
    kernel = { id: `k${++starts}`, channel: (onFrame as { id: number }).id, index: 0, count: 0 }
    return { status: 'ready', id: kernel.id }
  },
  notebook_send: ({ id, command }) => {
    const c = command as KernelCommand
    if (kernel?.id !== id) {
      return null
    }
    if (c.op === 'execute') {
      execute(c.code)
    } else {
      output('error', { ename: 'KeyboardInterrupt', evalue: '', traceback: ['KeyboardInterrupt'] })
      done('error')
    }
    return null
  },
  notebook_stop: ({ id }) => {
    kernel = kernel?.id === id ? null : kernel
    return null
  }
}
