/** The chat menu's items about child chats and sleeping (Phase 4 §6.1.6). */
import { useTranslation } from 'react-i18next'
import { ChevronsDownUpIcon, ListPlusIcon, MoonIcon } from 'lucide-react'
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '../../components/ui/context-menu'
import type { Session } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useSelection } from './selection'

/** "New child chat", fold or unfold, and "Sleep" (alone or with the children). */
export function ChildItems({ session, kids }: { session: Session; kids: Session[] }) {
  const { t } = useTranslation()
  const app = useApp.getState
  const folded = useSelection((s) => s.folded.includes(session.id))
  const ids = [session.id, ...kids.map((s) => s.id)]
  return (
    <>
      <ContextMenuItem onSelect={() => void app().newChildChat(session.id)}>
        <ListPlusIcon aria-hidden />
        {t('childChats.new')}
      </ContextMenuItem>
      {kids.length > 0 && (
        <ContextMenuItem onSelect={() => useSelection.getState().toggleFold(session.id)}>
          <ChevronsDownUpIcon aria-hidden />
          {folded ? t('childChats.show') : t('childChats.hide')}
        </ContextMenuItem>
      )}
      {kids.length === 0 ? (
        <ContextMenuItem onSelect={() => void app().sleep([session.id])}>
          <MoonIcon aria-hidden />
          {t('multi.sleep')}
        </ContextMenuItem>
      ) : (
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <MoonIcon aria-hidden />
            {t('multi.sleep')}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem onSelect={() => void app().sleep([session.id])}>
              {t('childChats.this')}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => void app().sleep(ids)}>
              {t('childChats.with', { n: kids.length })}
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
      )}
    </>
  )
}
