/** "Writing on your phone…" in a chat of the computer, while a paired phone writes in the same chat. */
import { listen } from '@tauri-apps/api/event'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { WritingSign } from '../../components/WritingSign'
import { useWriting } from '../../lib/writing'

/** The line for chat `sessionId`; key it by the chat, so a sign never moves to another one. */
export function PhoneWriting({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation()
  const [writing, say] = useWriting()
  useEffect(() => {
    const unlisten = listen<{ id: string; on: boolean }>('phone://typing', ({ payload }) => {
      if (payload.id === sessionId) {
        say(payload.on)
      }
    })
    return () => void unlisten.then((u) => u())
  }, [sessionId, say])
  return <WritingSign text={writing && t('phone.writing')} />
}
