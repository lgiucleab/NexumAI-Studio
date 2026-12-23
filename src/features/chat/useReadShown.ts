/** Reads the chat on screen once the user is back at it. Mounted once in every window. */
import { useEffect } from 'react'
import { tabKey } from '../../stores/layout'
import { focusedContent, useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'

/**
 * When the window gets the keyboard, or the chat comes on screen (its tab, a page or Settings
 * closing). Not when the mark itself changes: "Mark as unread" on the chat in front holds.
 */
export function useReadShown(): void {
  const key = useApp((s) => {
    const shown = focusedContent(s)
    return s.screen === 'work' && shown ? tabKey(shown) : null
  })
  const covered = useSettings((s) => s.open)
  useEffect(() => {
    const read = () => useApp.getState().readShown()
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [key, covered])
}
