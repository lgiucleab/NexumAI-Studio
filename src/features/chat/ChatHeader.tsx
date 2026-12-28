/**
 * The chat's header: the project and the title (always readable), then how many files changed
 * (shows or hides the Changes panel) and ⋯, the chat's menu. A chat open in its terminal has the
 * switch back too. A chat alone has no tab row: its header is the window's top bar, with the tab
 * row's + and quick commands.
 */
import { EllipsisIcon, InfoIcon } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import type { Session } from '../../lib/api'
import { setChatPrefs, useChatPrefs } from '../../lib/chat-prefs'
import { cn } from '../../lib/cn'
import { activeTab, targetKey, useApp } from '../../stores/app'
import { NewTab } from '../panes/TabStrip'
import { useTopRoom } from '../panes/topRoom'
import { QuickCommandsMenu } from '../quick/QuickCommandsMenu'
import { ChatMenu } from '../sidebar/ChatMenu'
import { useBeside, useChatGit } from './DetailsCard'

/** Between the project and the title: punctuation, not a translatable string. */
const SLASH = '/'

/** Props: what the header shows. */
type Props = {
  /** Empty when the session has no project. */
  projectName: string
  title: string
  /** It is the window's top bar. */
  top?: boolean
  /** The chat shows here, so its details card can. */
  mayDetail?: boolean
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

/** The header bar, as tall as the tab row. */
export function ChatHeader({ projectName, title, top, mayDetail, session, more, children }: Props) {
  const { t } = useTranslation()
  const room = useTopRoom()
  const details = useChatPrefs((s) => s.details)
  const detailed = mayDetail ? session : undefined
  const hasDetails = useChatGit(detailed) !== null
  const beside = useBeside(detailed)
  // Tauri drags the window only from the pressed element itself, so each part says it.
  const drag = top || undefined
  return (
    <header
      data-tauri-drag-region={drag}
      className={cn(
        'flex h-app-header flex-none items-center gap-1.5 border-b border-border px-3.5 whitespace-nowrap',
        top && room
      )}
    >
      {projectName && (
        <>
          <span
            data-tauri-drag-region={drag}
            className="min-w-0 shrink-[4] truncate text-[13px] text-muted-foreground"
          >
            {projectName}
          </span>
          <span aria-hidden className="text-[13px] text-faint">
            {SLASH}
          </span>
        </>
      )}
      <h1
        data-tauri-drag-region={drag}
        className="min-w-0 truncate font-medium text-foreground"
        title={title}
      >
        {title}
      </h1>
      <div className="ml-auto flex flex-none items-center gap-1.5">
        {children}
        {session && !session.originDevice && <ChangesButton id={session.id} className={beside} />}
        {hasDetails && (
          <Button
            variant="ghost-muted"
            size="toolbar"
            aria-label={t('chat.details.title')}
            title={t('chat.details.title')}
            aria-pressed={details}
            className="hidden @[900px]/chat:inline-flex"
            onClick={() => setChatPrefs({ details: !details })}
          >
            <InfoIcon aria-hidden />
          </Button>
        )}
        {top && (
          <>
            <NewTab />
            <QuickCommandsMenu />
          </>
        )}
        {session && (
          <ChatMenu session={session} more={more} alone={top}>
            <Button
              variant="ghost-muted"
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
function ChangesButton({ id, className }: { id: string; className?: string }) {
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
      className={className}
      onClick={() => useApp.getState().panelShortcut('changes')}
    >
      {t('changes.changes')} <span className="text-muted-foreground">{files}</span>
    </Button>
  )
}
