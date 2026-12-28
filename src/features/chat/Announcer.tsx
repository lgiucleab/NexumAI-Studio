/**
 * What a screen reader hears about the open chat: an answer is ready, the agent asks for
 * permission, or the turn failed. Nothing is said about how a chat was when it was opened.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

type Props = {
  /** The chat's id. */
  chat: string
  running: boolean
  /** The open permission request, if any. */
  request?: string
  /** The last turn failed. */
  failed: boolean
}

/** The hidden line that is read out. */
export function Announcer({ chat, running, request, failed }: Props) {
  const { t } = useTranslation()
  const before = useRef({ chat, running, request })
  // Counted, so that the same words twice in a row are read twice.
  const [said, setSaid] = useState<{ n: number; what: 'ready' | 'asks' | 'failed' | null }>({
    n: 0,
    what: null
  })
  useEffect(() => {
    const was = before.current
    before.current = { chat, running, request }
    if (was.chat !== chat) {
      setSaid({ n: 0, what: null })
    } else if (request && request !== was.request) {
      setSaid((s) => ({ n: s.n + 1, what: 'asks' }))
    } else if (was.running && !running) {
      setSaid((s) => ({ n: s.n + 1, what: failed ? 'failed' : 'ready' }))
    }
  }, [chat, running, request, failed])
  return (
    <div aria-live="polite" className="sr-only" data-testid="announcer">
      {said.what && <span key={said.n}>{t(`chat.announce.${said.what}`)}</span>}
    </div>
  )
}
