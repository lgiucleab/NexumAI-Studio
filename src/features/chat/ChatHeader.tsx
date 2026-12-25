/**
 * The chat's header: its title (always readable), the project, then how many files changed (shows
 * or hides the Changes panel) and ⋯, the chat's menu. A chat open in its terminal has the switch
 * back too. It leaves room for the fixed window buttons (WindowButtons) that sit over its ends
 * while the sidebar or the right panel is hidden.
 */
import { EllipsisIcon } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import type { Session } from '../../lib/api'
import { activeTab, targetKey, useApp } from '../../stores/app'
import { useSidebar } from '../../stores/sidebar'
import { cn } from '../../lib/cn'
import { isMac } from '../../lib/platform'
import { ChatMenu } from '../sidebar/ChatMenu'

/** Props: what the header shows. */
type Props = {
  /** Empty when the session has no project. */
  projectName: string
  title: string
  /** The saved chat; none for a draft. */
  session?: Session
  /** Extra items for the menu's "More". */
  more?: ReactNode
  /** Said or shown before the buttons (the way back from the terminal, "read-only"). */
  children?: ReactNode
}

/** Opens the chat's right-click menu under the pressed button. */
function openMenu(e: MouseEvent<HTMLElement>) {
  const { right, bottom } = e.currentTarget.getBoundingClientRect()
  e.currentTarget.dispatchEvent(
    new window.MouseEvent('contextmenu', { bubbles: true, clientX: right, clientY: bottom })
  )
}

/** The header bar, as tall as the app header row. */
export function ChatHeader({ projectName, title, session, more, children }: Props) {
  const { t } = useTranslation()
  const collapsed = useSidebar((s) => s.collapsed)
  const panelHidden = useApp((s) => !s.rightPanel)
  return (
    <header
      // With the sidebar hidden this row is the window's top edge: it drags the window and,
      // on macOS, leaves room for the traffic lights.
      data-tauri-drag-region={collapsed || undefined}
      className={cn(
        'flex h-app-header flex-none items-center gap-2.5 border-b border-border px-3.5 whitespace-nowrap',
        // Room for the fixed sidebar button (and the traffic lights).
        collapsed && (isMac ? 'pl-[120px]' : 'pl-[48px]'),
        panelHidden && 'pr-[calc(var(--wc)+3rem)]'
      )}
    >
      <h1 className="min-w-0 truncate font-medium text-foreground" title={title}>
        {title}
      </h1>
      {projectName && (
        <span className="min-w-0 shrink-[4] truncate text-[13px] text-muted-foreground">
          {projectName}
        </span>
      )}
      <div className="ml-auto flex flex-none items-center gap-1.5">
        {children}
        {session && !session.originDevice && <ChangesButton id={session.id} />}
        {session && (
          <ChatMenu session={session} more={more}>
            <Button
              variant="outline"
              size="toolbar"
              aria-label={t('chatMenu.options')}
              aria-haspopup="menu"
              onClick={openMenu}
            >
              <EllipsisIcon aria-hidden />
            </Button>
          </ChatMenu>
        )}
      </div>
    </header>
  )
}

/** "Changes 3": shows or hides the panel's Changes; nothing while no file changed. */
function ChangesButton({ id }: { id: string }) {
  const { t } = useTranslation()
  const files = useApp((s) => {
    const st = s.git[targetKey({ sessionId: id })]
    return st && st !== 'loading' ? st.files.length : 0
  })
  const open = useApp((s) => s.rightPanel && activeTab(s).kind === 'changes')
  if (files === 0) {
    return null
  }
  return (
    <Button
      variant="outline"
      size="toolbar"
      aria-pressed={open}
      onClick={() => useApp.getState().panelShortcut('changes')}
    >
      {t('changes.changes')} <span className="text-muted-foreground">{files}</span>
    </Button>
  )
}
