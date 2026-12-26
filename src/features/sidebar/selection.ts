/**
 * Several chats selected in the sidebar (Phase 4 §6.1.6): ⌘/Ctrl-click adds one, Shift-click
 * takes the range, Esc or a plain click clears. Also which parents hide their child chats
 * (kept on this device).
 */
import { create } from 'zustand'

const FOLDED = 'nexum.foldedChats'

/** The stored folds; a broken value counts as none. */
function readFolds(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(FOLDED) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** The selection, the folds and what changes them. */
type Selection = {
  ids: string[]
  /** Where a Shift-click's range starts. */
  anchor: string | null
  /** Each project's rows as shown, set by the sidebar: a range never takes a hidden chat. */
  order: string[][]
  folded: string[]
  /** Takes a click on a row; false = a plain click, which should open the chat. */
  click(id: string, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): boolean
  clear(): void
  toggleFold(id: string): void
}

export const useSelection = create<Selection>()((set, get) => ({
  ids: [],
  anchor: null,
  order: [],
  folded: readFolds(),
  click(id, e) {
    const { ids, anchor, order } = get()
    if (e.shiftKey) {
      const rows = order.find((x) => x.includes(id)) ?? []
      const from = anchor ? rows.indexOf(anchor) : -1
      const to = rows.indexOf(id)
      const range =
        from === -1 || to === -1 ? [id] : rows.slice(Math.min(from, to), Math.max(from, to) + 1)
      set({ ids: [...new Set([...ids, ...range])], anchor: from === -1 ? id : anchor })
      return true
    }
    if (e.metaKey || e.ctrlKey) {
      set({ ids: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id], anchor: id })
      return true
    }
    // The opened chat is where a Shift-click would start.
    set({ ids: [], anchor: id })
    return false
  },
  clear: () => set({ ids: [] }),
  toggleFold(id) {
    const { folded } = get()
    const next = folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id]
    localStorage.setItem(FOLDED, JSON.stringify(next))
    set({ folded: next })
  }
}))
