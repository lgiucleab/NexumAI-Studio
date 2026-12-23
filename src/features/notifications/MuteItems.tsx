/** Muting a chat, or every chat of its worktree, from its right-click menu (Phase 4 §6.9.1). */
import { BellOffIcon, CheckIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '../../components/ui/context-menu'
import { flip, isMuted, usePrefs, type About } from './notify'

/** The menu's item; a chat with a worktree of its own chooses between the two. */
export function MuteItems({ chat }: { chat: About }) {
  const { t } = useTranslation()
  const { muted } = usePrefs()
  const item = (value: string, name: string, icon = false) => (
    <ContextMenuItem onSelect={() => flip('muted', value)}>
      {icon && <BellOffIcon aria-hidden />}
      {name}
      {muted.includes(value) && <CheckIcon aria-hidden className="ml-auto" />}
    </ContextMenuItem>
  )
  if (!chat.worktreePath) {
    return item(chat.id, t('notify.mute'), true)
  }
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <BellOffIcon aria-hidden />
        {t('notify.mute')}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent>
        {item(chat.id, t('notify.muteChat'))}
        {item(chat.worktreePath, t('notify.muteWorktree'))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/** The small crossed bell of a muted chat's row. */
export function MutedMark({ chat }: { chat: About }) {
  const { t } = useTranslation()
  return isMuted(usePrefs(), chat) ? (
    <BellOffIcon
      role="img"
      aria-label={t('notify.muted')}
      size={11}
      className="flex-none text-faint"
    />
  ) : null
}
