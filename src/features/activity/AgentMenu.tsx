/**
 * Orca's "Agent" right-click menu for Activity rows: one row, or the whole selection.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useTranslation } from 'react-i18next'
import { Bell, BellOff, Copy, ExternalLink, PanelRight, X } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '../../components/ui/context-menu'
import { clearThreads, copyPath, copyTitle, markThreads, openThread } from './actions'
import { setActivityPrefs } from './prefs'
import type { Thread } from './threads'

/** The right-click menu: Orca's "Agent" menu, for one row or the whole selection. */
export function AgentMenu({ targets, children }: { targets: Thread[]; children: React.ReactNode }) {
  const { t } = useTranslation()
  const one = targets.length === 1 ? targets[0] : null
  const anyUnread = targets.some((x) => x.unread && !x.todo)
  const canUnread = targets.some((x) => !x.unread && !x.todo)
  const clearable = targets.filter((x) => x.clearable)
  return (
    <ContextMenu>
      {/* A plain wrapper takes the trigger's props; the row component would drop them. */}
      <ContextMenuTrigger asChild>
        <div>{children}</div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ContextMenuLabel>{t('activity.menu.label')}</ContextMenuLabel>
        {one ? (
          <>
            <ContextMenuItem onSelect={() => openThread(one)}>
              <PanelRight />
              {t('activity.menu.open')}
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => {
                setActivityPrefs({ body: 'projects' })
                openThread(one)
              }}
            >
              <ExternalLink />
              {t('activity.menu.goToProject')}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => copyPath(one)}>
              {t('activity.menu.copyPath')}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => copyTitle(one)}>
              <Copy />
              {t('activity.menu.copyTitle')}
            </ContextMenuItem>
            <ContextMenuSeparator />
            {one.unread ? (
              <ContextMenuItem disabled={one.todo} onSelect={() => markThreads([one], false)}>
                <BellOff />
                {t('activity.menu.markRead')}
              </ContextMenuItem>
            ) : (
              <ContextMenuItem disabled={one.todo} onSelect={() => markThreads([one], true)}>
                <Bell />
                {t('activity.menu.markUnread')}
              </ContextMenuItem>
            )}
            {one.clearable && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => clearThreads([one])}>
                  <X />
                  {t('activity.menu.clear')}
                </ContextMenuItem>
              </>
            )}
          </>
        ) : (
          <>
            {anyUnread ? (
              <ContextMenuItem onSelect={() => markThreads(targets, false)}>
                <BellOff />
                {t('activity.menu.markManyRead', { count: targets.length })}
              </ContextMenuItem>
            ) : (
              <ContextMenuItem disabled={!canUnread} onSelect={() => markThreads(targets, true)}>
                <Bell />
                {canUnread
                  ? t('activity.menu.markManyUnread', { count: targets.length })
                  : t('activity.menu.markUnread')}
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={clearable.length === 0}
              onSelect={() => clearThreads(clearable)}
            >
              <X />
              {clearable.length
                ? t('activity.menu.clearMany', { count: targets.length })
                : t('activity.menu.clear')}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}
