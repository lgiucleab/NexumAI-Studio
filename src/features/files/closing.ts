/** Closing tabs of files with unsaved text, and forgetting files no tab shows (Phase 4 §6.5.1). */
import { useEditorPrefs } from '../../lib/editor-prefs'
import { useApp } from '../../stores/app'
import { setCloseGuard } from '../../stores/closeGuard'
import { allTabs, tabKey, type TabContent } from '../../stores/layout'
import { bufferKey, dropBuffer, saveBuffer, unsaved, useBuffers } from './buffers'

/** The buffers some tab still shows, in any project. */
function shown(except?: string): Set<string> {
  const tabs = Object.values(useApp.getState().layouts).flatMap((l) => (l ? allTabs(l) : []))
  return new Set(
    tabs.flatMap((t) =>
      t.kind === 'preview' && tabKey(t) !== except ? [bufferKey(t.target, t.path)] : []
    )
  )
}

/** Answers the question asked when a tab with unsaved text closes. */
export async function answerClose(answer: 'save' | 'discard' | 'cancel'): Promise<void> {
  const asked = useBuffers.getState().closing
  useBuffers.setState({ closing: null })
  if (!asked || answer === 'cancel') {
    return
  }
  if (answer === 'discard') {
    dropBuffer(asked.key)
  } else if (
    // Only a version the question told of is replaced.
    !(await saveBuffer(asked.key, useBuffers.getState().files[asked.key]?.conflict))
  ) {
    // It stays open: the warning over its text says why.
    useApp.getState().activateTab(asked.tab)
    return
  }
  useApp.getState().closeTab(asked.tab)
}

/** A tab with unsaved text saves first, and asks when that isn't possible. */
function guard(tab: TabContent): boolean {
  if (tab.kind !== 'preview') {
    return false
  }
  const key = bufferKey(tab.target, tab.path)
  const b = useBuffers.getState().files[key]
  // Another tab still shows the file: nothing is lost.
  if (!b || !unsaved(b) || shown(tabKey(tab)).has(key)) {
    return false
  }
  const ask = () => useBuffers.setState({ closing: { tab: tabKey(tab), key } })
  if (b.conflict || !useEditorPrefs.getState().autosave) {
    ask()
  } else {
    void saveBuffer(key).then((ok) => (ok ? useApp.getState().closeTab(tabKey(tab)) : ask()))
  }
  return true
}

/** Starts the editor's upkeep: closing tabs, and forgetting files no tab shows. Called once. */
export function startBuffers(): () => void {
  setCloseGuard(guard)
  const saveAll = () => {
    if (useEditorPrefs.getState().autosave) {
      Object.keys(useBuffers.getState().files).forEach((key) => void saveBuffer(key))
    }
  }
  window.addEventListener('blur', saveAll)
  const stop = useApp.subscribe((s, before) => {
    if (s.layouts === before.layouts) {
      return
    }
    const open = shown()
    for (const [key, b] of Object.entries(useBuffers.getState().files)) {
      if (!open.has(key) && !unsaved(b)) {
        dropBuffer(key)
      }
    }
  })
  return () => {
    window.removeEventListener('blur', saveAll)
    stop()
    setCloseGuard(() => false)
  }
}
