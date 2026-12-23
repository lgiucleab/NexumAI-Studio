/** Opens the web links of chats and terminals, and holds the one popover that asks where. */
import { useCallback, useState, type ReactNode } from 'react'
import { openLink, type ApiError } from '../../lib/api'
import { useBrowserPrefs } from '../../lib/browserPrefs'
import { isMac } from '../../lib/platform'
import { linkGesture } from '../../lib/terminal/links'
import { copyText, toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { FollowLink, type Follow } from './follow'
import { LinkPopover, type LinkClick } from './LinkPopover'

/** In a browser tab. */
const here = (uri: string) => useApp.getState().openBrowser(uri)
/** In the system's browser. */
const outside = (uri: string) => void openLink(uri).catch((e: ApiError) => toastError(e))

/** Lets everything inside open links. */
export function Links({ children }: { children: ReactNode }) {
  const [link, setLink] = useState<LinkClick | null>(null)
  const follow = useCallback<Follow>((e, uri) => {
    const gesture = linkGesture(e, isMac, useBrowserPrefs.getState().links)
    if (gesture === 'builtin') {
      here(uri)
    } else if (gesture === 'system') {
      outside(uri)
    } else if (gesture === 'popover') {
      setLink({ uri, x: e.clientX, y: e.clientY })
    }
  }, [])
  return (
    <FollowLink.Provider value={follow}>
      {children}
      <LinkPopover
        link={link}
        onClose={() => setLink(null)}
        onBuiltin={here}
        onSystem={outside}
        onCopy={(uri) => void copyText(uri)}
      />
    </FollowLink.Provider>
  )
}
