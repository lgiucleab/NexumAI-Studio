/** How the file editor behaves (Settings → Code and terminal, Phase 4 §6.5). Kept on this device. */
import { create } from 'zustand'

/** The choices. */
export type EditorPrefs = {
  /** Files are saved a second after the typing stops. */
  autosave: boolean
  wordWrap: boolean
  /** Vim's keys in the editor. */
  vim: boolean
  /** Who last changed the line the cursor is on. */
  blame: boolean
}

const KEY = 'nexum.editorPrefs'

/** What nobody has changed yet. */
const DEFAULTS: EditorPrefs = { autosave: true, wordWrap: true, vim: false, blame: true }

/** The saved choices over the defaults; one of another type counts as not saved. */
function saved(): EditorPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    const good = Object.entries(DEFAULTS).filter(([k, d]) => typeof v?.[k] === typeof d)
    return { ...DEFAULTS, ...Object.fromEntries(good.map(([k]) => [k, v[k]])) }
  } catch {
    return DEFAULTS
  }
}

/** The choices, with the hook to read them. */
export const useEditorPrefs = create<EditorPrefs>()(() => saved())

/** Changes some choices and keeps them. */
export function setEditorPrefs(change: Partial<EditorPrefs>) {
  useEditorPrefs.setState(change)
  localStorage.setItem(KEY, JSON.stringify(useEditorPrefs.getState()))
}
