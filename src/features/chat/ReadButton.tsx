/** "Read aloud" under a reply, "Stop" while it is read; nothing on a computer without voices. */
import { Square, Volume2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { readAloud, stopReading, useCanRead, useReading } from './readAloud'

/** The button. `id` is the reply's: its chat's id, `:` and its item's key. */
export function ReadButton({ id, text }: { id: string; text: string }) {
  const { t } = useTranslation()
  const reading = useReading((s) => s.key === id)
  if (!useCanRead()) {
    return null
  }
  const Icon = reading ? Square : Volume2
  return (
    <Button
      variant="ghost"
      size="xs"
      onClick={() => (reading ? stopReading() : readAloud(id, text))}
    >
      <Icon aria-hidden />
      {t(reading ? 'chat.stopReading' : 'chat.readAloud')}
    </Button>
  )
}
