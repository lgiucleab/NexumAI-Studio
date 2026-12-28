/** Asks how a chat goes on with another agent: in the same chat, or in a new one with a summary. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '../../components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '../../components/ui/radio-group'
import type { ClientKind } from '../../lib/api'

/** Props: the chat's agent and the one picked; `onGo` hears whether to stay in this chat. */
type Props = {
  from: ClientKind
  to: ClientKind
  onGo: (here: boolean) => void
  onClose: () => void
}

/** The question. */
export function SwitchDialog({ from, to, onGo, onClose }: Props) {
  const { t } = useTranslation()
  const [how, setHow] = useState<'here' | 'fresh'>('here')
  const agent = t(`clients.${to}`)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t('chat.switch.title', { agent })}</DialogTitle>
        <DialogDescription>
          {t('chat.switch.now', { agent: t(`clients.${from}`) })}
        </DialogDescription>
        <RadioGroup
          value={how}
          onValueChange={(v) => setHow(v as typeof how)}
          aria-label={t('chat.switch.title', { agent })}
        >
          {(['here', 'fresh'] as const).map((x) => (
            <label key={x} className="flex gap-2.5 rounded-lg border border-input p-3 text-[14px]">
              <RadioGroupItem value={x} aria-label={t(`chat.switch.${x}`)} className="mt-0.5" />
              <span>
                <span className="font-medium">{t(`chat.switch.${x}`)}</span>
                <span className="block text-[13px] text-muted-foreground">
                  {t(`chat.switch.${x}Hint`, { agent })}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>
        <DialogFooter>
          <Button size="sm" variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              onClose()
              onGo(how === 'here')
            }}
          >
            {t('chat.switch.go')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
