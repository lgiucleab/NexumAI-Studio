/**
 * Whether the sessions sidebar is collapsed, and how it lists the chats: under their projects, or
 * all of them with the latest first. Both stay on this device (localStorage, like the theme).
 */
import { create } from 'zustand'

const KEY = 'nexum.sidebarCollapsed'
const VIEW = 'nexum.sidebarView'

/** How the chats are listed. */
export type SidebarView = 'project' | 'latest'

/** The sidebar's collapsed state and view. */
export const useSidebar = create<{
  collapsed: boolean
  view: SidebarView
  toggle(): void
  show(view: SidebarView): void
}>((set, get) => ({
  collapsed: localStorage.getItem(KEY) === 'true',
  view: localStorage.getItem(VIEW) === 'latest' ? 'latest' : 'project',
  show(view) {
    localStorage.setItem(VIEW, view)
    set({ view })
  },
  toggle() {
    const collapsed = !get().collapsed
    localStorage.setItem(KEY, String(collapsed))
    set({ collapsed })
  }
}))
