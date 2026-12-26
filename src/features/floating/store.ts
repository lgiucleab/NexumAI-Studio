/**
 * The floating terminal's tabs and whether it shows (Orca's floating workspace, terminals only).
 * Its shells start in the home folder and belong to no project; hiding the panel leaves them
 * running. The panel's place is kept on this device.
 */
import { create } from 'zustand'
import { ptyOpenShell } from '../../lib/api'
import type { Opener } from '../terminals/entry'
import { noteFor, type Back } from '../terminals/kept'
import { terminals } from '../terminals/registry'
import { anchor, parse, viewport, type Anchored, type Bounds } from './bounds'

const KEY = 'nexum.floatingTerminal'

/** One terminal; `n` is the number in its name. */
export type FloatingTab = { id: string; n: number }

/** The terminal registry's key of a floating tab. */
export const floatingKey = (id: string) => `floating:${id}`

/** The panel's state and actions. */
type Floating = {
  open: boolean
  full: boolean
  tabs: FloatingTab[]
  active: string | null
  /** Where the user put it; null until they do. */
  place: Anchored | null
  /** Shows the panel (with a first terminal), or hides it. */
  toggle: () => void
  add: () => void
  select: (id: string) => void
  /** Ends a terminal; the last one hides the panel. */
  close: (id: string) => void
  setFull: (full: boolean) => void
  /** Keeps a place the user chose. */
  move: (bounds: Bounds) => void
  /** Takes up a terminal that went on while the app was closed; the panel stays as it is. */
  resume: (tab: FloatingTab, back: Pick<Back, 'from' | 'lost'>) => void
}

/** Starts the shell of a floating terminal. */
const shell =
  ({ id, n }: FloatingTab): Opener =>
  (c, r, ch) =>
    ptyOpenShell(null, c, r, ch, false, noteFor({ kind: 'floating', id, n }))

/** The floating terminal's store. */
export const useFloating = create<Floating>()((set, get) => ({
  open: false,
  full: false,
  tabs: [],
  active: null,
  place: parse(localStorage.getItem(KEY)),

  toggle() {
    const open = !get().open
    set({ open })
    if (open && get().tabs.length === 0) {
      get().add()
    }
  },

  add() {
    const id = crypto.randomUUID()
    const { tabs } = get()
    let n = 1
    while (tabs.some((t) => t.n === n)) {
      n++
    }
    set({ tabs: [...tabs, { id, n }], active: id })
    void terminals.start(floatingKey(id), shell({ id, n }))
  },

  select: (id) => set({ active: id }),

  close(id) {
    const { tabs, active } = get()
    const at = tabs.findIndex((t) => t.id === id)
    const left = tabs.filter((t) => t.id !== id)
    set({
      tabs: left,
      active: active === id ? ((left[at] ?? left.at(-1))?.id ?? null) : active,
      open: get().open && left.length > 0
    })
    void terminals.kill(floatingKey(id))
  },

  setFull: (full) => set({ full }),

  move(bounds) {
    const place = anchor(bounds, viewport())
    set({ place })
    localStorage.setItem(KEY, JSON.stringify(place))
  },

  resume({ id, n }, { from, lost }) {
    set((s) => ({ tabs: [...s.tabs, { id, n }], active: s.active ?? id }))
    void (lost
      ? terminals.start(floatingKey(id), shell({ id, n }), from)
      : terminals.adopt(floatingKey(id), from))
  }
}))
