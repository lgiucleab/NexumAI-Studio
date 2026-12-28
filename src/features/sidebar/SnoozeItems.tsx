/** The Snooze entry of a chat's menu: for how long, or "Wake it now" on a snoozed one. */
import { AlarmClockIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '../../components/ui/context-menu'
import type { Session } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useNow } from './settled'
import { isSnoozed, snoozeTimes } from './snooze'

/** Its own component, so the clock runs only while the menu is open. */
export function SnoozeItems({ session }: { session: Session }) {
  const { t } = useTranslation()
  const now = useNow()
  const until = (snoozedUntil: number | null) =>
    void useApp.getState().updateSession(session.id, { snoozedUntil })
  if (isSnoozed(session, now)) {
    return (
      <ContextMenuItem onSelect={() => until(null)}>
        <AlarmClockIcon aria-hidden />
        {t('chatMenu.unsnooze')}
      </ContextMenuItem>
    )
  }
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <AlarmClockIcon aria-hidden />
        {t('chatMenu.snooze')}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent>
        {snoozeTimes(new Date(now)).map(({ key, at }) => (
          <ContextMenuItem key={key} onSelect={() => until(at)}>
            {t(`chatMenu.snoozeFor.${key}`)}
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}
