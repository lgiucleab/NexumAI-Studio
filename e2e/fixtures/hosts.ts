/** The mocked backend's SSH hosts: none at first; `web` and `gpu` are in the user's SSH config. */
import { emit } from '@tauri-apps/api/event'
import type { HostRow } from '../../src/lib/api'

/** The key every host here shows. */
const KEY = 'SHA256:k3VxExampleOnly9fQe'
let list: HostRow[] = []

/** Changes a host and tells the app, as the backend does. */
function change(id: unknown, part: Partial<HostRow>) {
  list = list.map((h) => (h.host.id === id ? { ...h, ...part } : h))
  void emit('ssh://changed')
  return null
}

/** The hosts' commands. A host is new until its key was trusted; one named "down" never answers. */
export const hostReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  ssh_hosts: () => list,
  ssh_config_hosts: () => ['web', 'gpu'],
  ssh_add: ({ host, name }) => {
    const id = `host-${list.length + 1}`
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
    if (trust !== KEY) {
      return KEY
    }
    return change(id, { state: 'on', helper: 'missing' })
  },
  ssh_disconnect: ({ id }) => change(id, { state: 'off', helper: null }),
  ssh_install: ({ id }) => change(id, { helper: 'on', running: 2 }),
  ssh_uninstall: ({ id }) => change(id, { helper: 'missing', running: 0 }),
  ssh_rename: ({ id, name }) => {
    const row = list.find((h) => h.host.id === id)!
    return change(id, { host: { ...row.host, name: String(name) } })
  },
  ssh_remove: ({ id }) => {
    list = list.filter((h) => h.host.id !== id)
    return change(id, {})
  }
}
