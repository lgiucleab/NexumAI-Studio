/** The mocked backend's SSH hosts: none at first; `web` and `gpu` are in the user's SSH config. */
import { emit } from '@tauri-apps/api/event'
import type { Account, HostPort, HostRow, MachinePlan, WslDistro } from '../../src/lib/api'

declare global {
  // Merges into the DOM's Window, which only an interface can do.
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    /** SSH hosts that are there from the start (set by a test before loading), and how one changes. */
    __hosts?: HostRow[]
    /** The Linux distributions of this computer; none, unless a test sets them. */
    __wsl?: WslDistro[]
    /** The cloud machines of the project's repo file, and the end of making one. */
    __machines?: MachinePlan[]
    __machineMade?: (error?: string) => void
    __machineStopped?: () => void
    __changeHost: (id: string, part: Partial<HostRow>) => void
  }
}

/** The key every host here shows. */
const KEY = 'SHA256:k3VxExampleOnly9fQe'
let list: HostRow[] = window.__hosts ?? []
/** What listens on a host. */
let ports: HostPort[] = [
  { there: 5173, program: 'vite', here: null },
  { there: 5432, program: 'postgres', here: null }
]
/** Where the project is on each host. */
const folders: Record<string, string> = {}

/** An agent's sign-in on a host. */
const there = (id: unknown, client: Account['client']): Account => ({
  id: `${client}-there`,
  client,
  name: list.find((h) => h.host.id === id)?.host.name ?? '',
  color: '#8b8b8b',
  configDir: `/nexum-ssh/${id}`,
  icon: null,
  createdAt: 1
})

/** Changes a host and tells the app, as the backend does. */
function change(id: unknown, part: Partial<HostRow>) {
  list = list.map((h) => (h.host.id === id ? { ...h, ...part } : h))
  void emit('ssh://changed')
  return null
}

window.__changeHost = change

/** The hosts' commands. A host is new until its key was trusted; one named "down" never answers. */
export const hostReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  ssh_hosts: () => list,
  ssh_config_hosts: () => ['web', 'gpu'],
  ssh_wsl: () => window.__wsl ?? [],
  ssh_add: ({ host, name }) => {
    const id = `0198c5a2-7c1e-7000-8000-00000000000${list.length + 1}`
    const added = { id, host: String(host), name: String(name || host), inUse: false }
    list = [
      ...list,
      {
        host: added,
        address: `me@${host}`,
        through: null,
        state: 'off',
        helper: null,
        running: 0,
        machine: null,
        error: null
      }
    ]
    return id
  },
  ssh_connect: ({ id, trust }) => {
    if (list.find((h) => h.host.id === id)?.host.host === 'down') {
      const error = { code: 'ssh.refused', message: 'refused' }
      change(id, { error })
      throw error
    }
    const { host, inUse } = list.find((h) => h.host.id === id)!.host
    if (trust !== KEY && !inUse && !host.startsWith('wsl:')) {
      return KEY
    }
    // One that was in use has its helper.
    const known = list.find((h) => h.host.id === id)?.host.inUse
    return change(id, { state: 'on', helper: known ? 'on' : 'missing' })
  },
  ssh_disconnect: ({ id }) => change(id, { state: 'off', helper: null }),
  ssh_install: ({ id }) => change(id, { helper: 'on', running: 2 }),
  ssh_uninstall: ({ id }) => change(id, { helper: 'missing', running: 0 }),
  ssh_rename: ({ id, name }) => {
    const row = list.find((h) => h.host.id === id)!
    return change(id, { host: { ...row.host, name: String(name) } })
  },
  ssh_known_accounts: () => [],
  ssh_accounts: ({ id }) => [
    { account: there(id, 'claude'), status: { signedIn: true, method: null } },
    { account: there(id, 'codex'), status: { signedIn: false, method: null } }
  ],
  ssh_folder: ({ id }) => folders[String(id)] ?? null,
  ssh_set_folder: ({ id, folder }) => {
    if (folder === '~/nope') {
      throw { code: 'ssh.folder', message: 'not a repository' }
    }
    return (folders[String(id)] = String(folder).replace('~', '/home/me'))
  },
  machines_list: () => window.__machines ?? [],
  machine_create: ({ name, approvedOnce }) => {
    if (!approvedOnce) {
      throw { code: 'hooks.untrusted', message: 'not approved' }
    }
    // Waits until the test says how it went.
    return new Promise((resolve, reject) => {
      window.__machineMade = (error) => {
        if (error) {
          return reject({ code: 'ssh.machine', message: error })
        }
        const id = hostReplies.ssh_add!({ host: 'root@10.0.0.7', name })
        change(id, { machine: String(name) })
        resolve(id)
      }
      window.__machineStopped = () => resolve(null)
    })
  },
  machine_stop: () => window.__machineStopped?.() ?? null,
  machine_destroy: ({ id }) => hostReplies.ssh_remove!({ id }),
  ssh_ports: () => ports,
  ssh_forward: ({ there, here }) => {
    if (here === 22) {
      throw { code: 'ssh.port', message: 'taken' }
    }
    const port = Number(there)
    const program = ports.find((p) => p.there === port)?.program ?? null
    const added = { there: port, program, here: Number(here ?? port) }
    ports = [...ports.filter((p) => p.there !== port), added].sort((a, b) => a.there - b.there)
    return added.here
  },
  ssh_unforward: ({ there }) => {
    ports = ports.map((p) => (p.there === there ? { ...p, here: null } : p))
    return null
  },
  ssh_remove: ({ id }) => {
    list = list.filter((h) => h.host.id !== id)
    return change(id, {})
  }
}
