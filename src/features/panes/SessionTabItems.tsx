/**
 * The agent's own rows in a session tab's right-click menu: continue in a
 * terminal or in a chat (a new tab with a copy of the conversation, the
 * original stays), restart the agent, hand off to another one, and fork.
 */
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { ClientBadge } from '../../components/ClientBadge'
import {
  ContextMenuItem,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '../../components/ui/context-menu'
import type { Session } from '../../lib/api'
import { isMac } from '../../lib/platform'
import { findSession, useApp, accountsBeside } from '../../stores/app'
import { useSetup } from '../../stores/setup'
import { switchTargets } from '../chat/switchTargets'

/** The shortcut that continues a conversation in its other form (keyboard glyphs). */
const CONTINUE_KEYS = isMac ? '⇧⌘J' : 'Ctrl+Shift+F11'

/** Whether a chat shown as `view` can continue in the other form now. */
export function canContinue(session: Session, view: 'chat' | 'cli'): boolean {
  return (
    !session.originDevice &&
    // A copy made mid-reply would miss its end.
    session.status !== 'running' &&
    // The agent's terminal must be able to reopen a conversation.
    (view === 'cli' || useSetup.getState().agents[session.client]?.terminal !== false)
  )
}

/** The rows for session `id`, shown as `view`. */
export function SessionTabItems({ id, view }: { id: string; view: 'chat' | 'cli' }) {
  const { t } = useTranslation()
  const session = useApp((s) => findSession(s, id))
  const accounts = useApp(useShallow((s) => accountsBeside(s, session?.accountId)))
  const status = useApp((s) => s.status)
  const app = useApp.getState
  if (!session || session.originDevice) {
    return null
  }
  const running = session.status === 'running'
  const others = switchTargets(accounts, status, session.accountId).filter((x) => x.state === 'ok')
  return (
    <>
      <ContextMenuItem
        disabled={!canContinue(session, view)}
        onSelect={() => void app().continueIn(id, view === 'cli' ? 'chat' : 'cli')}
      >
        {t(view === 'cli' ? 'tabs.continueChat' : 'tabs.continueTerminal')}
        <ContextMenuShortcut>{CONTINUE_KEYS}</ContextMenuShortcut>
      </ContextMenuItem>
      {view === 'cli' ? (
        <ContextMenuItem onSelect={() => void app().restartAgent(id)}>
          {t('tabs.restartAgent')}
        </ContextMenuItem>
      ) : (
        <>
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={running || others.length === 0}>
              {t('tabs.handOff')}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {others.map(({ account }) => (
                <ContextMenuItem
                  key={account.id}
                  onSelect={() => void app().handOff(id, account.id)}
                >
                  <ClientBadge client={account.client} size={14} />
                  {account.name}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuItem disabled={running} onSelect={() => void app().forkSession(id)}>
            {t('chatMenu.fork')}
          </ContextMenuItem>
        </>
      )}
    </>
  )
}
