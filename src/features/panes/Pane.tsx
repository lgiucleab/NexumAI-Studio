/**
 * One tab group of the main area: its strip (none over a chat alone: the chat's header has the
 * title already) and its shown tab (a chat or its
 * CLI view, a draft or a chat being created, a terminal, a command, a browser page or a file preview),
 * or, when it has none, a new chat (in a split, Orca's empty-pane search). A press focuses it. Dropping a
 * tab or a sidebar row on its right half splits it side by side, on its bottom
 * half stacked, and anywhere else adds the tab to it.
 */
import { Part } from '../../components/Part'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn'
import { activeLayout, findSession, panelTarget, targetKey, useApp } from '../../stores/app'
import { activeOf, tabKey, type TabContent } from '../../stores/layout'
import { BrowserTab } from '../browser/BrowserTab'
import { GitGraph } from '../graph/GitGraph'
import { PrTab } from '../pr/PrTab'
import { FilePreview } from '../changes/FilePreview'
import { ChatView } from '../chat/ChatView'
import { TerminalView } from '../terminals/TerminalView'
import { droppedContent, isPaneDrag } from './drag'
import { EmptyGroup } from './EmptyGroup'
import { PaneFooter } from './PaneFooter'
import { TabStrip } from './TabStrip'

/** Where a drop lands in a group. */
type Zone = 'right' | 'down' | 'center'

/** The zone under the pointer: the right half splits beside, the bottom half below, the rest adds a tab. */
function zoneAt(e: React.DragEvent<HTMLElement>): Zone {
  const r = e.currentTarget.getBoundingClientRect()
  const x = r.width ? (e.clientX - r.left) / r.width : 0
  const y = r.height ? (e.clientY - r.top) / r.height : 0
  if (x > 0.5 && x - 0.5 >= y - 0.5) {
    return 'right'
  }
  return y > 0.5 ? 'down' : 'center'
}

/** Props: the group's id; whether its strip is the window's top bar; whether there are several groups. */
type Props = { id: string; top: boolean; several: boolean }

/** A tab group. */
export function Pane({ id, top, several }: Props) {
  const group = useApp((s) => activeLayout(s).groups[id])
  const focused = useApp((s) => activeLayout(s).focus === id)
  const focusGroup = useApp((s) => s.focusGroup)
  const start = useApp((s) => (several ? null : s.activeProject))
  const [zone, setZone] = useState<Zone | null>(null)
  if (!group) {
    return null
  }
  const shown = activeOf(group)
  const alone = top && group.tabs.length === 1 && shown?.kind === 'session'

  return (
    <section
      data-group={id}
      onPointerDownCapture={() => !focused && focusGroup(id)}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      {!alone && <TabStrip group={group} focused={focused} top={top} />}
      <div
        data-testid="pane"
        className="relative flex min-h-0 flex-1 flex-col"
        onDragOver={(e) => {
          if (isPaneDrag(e)) {
            e.preventDefault()
            setZone(zoneAt(e))
          }
        }}
        onDragLeave={() => setZone(null)}
        onDrop={(e) => {
          setZone(null)
          const dropped = droppedContent(e)
          if (!dropped) {
            return
          }
          e.preventDefault()
          const at = zoneAt(e)
          const app = useApp.getState()
          if (at === 'center') {
            app.moveTab(dropped, id, group.tabs.length)
          } else {
            app.splitTab(dropped, id, at)
          }
        }}
      >
        {shown ? (
          <Part of={tabKey(shown)}>
            <TabBody content={shown} compact={several} top={alone} group={id} />
          </Part>
        ) : start ? (
          // Not a tab: the message box is the start screen, and sending opens the chat.
          <Part key={start}>
            <ChatView content={{ kind: 'draft', projectId: start }} compact={false} />
          </Part>
        ) : (
          <EmptyGroup id={id} several={several} focused={focused} />
        )}
        {zone && (
          <div
            aria-hidden
            className={cn(
              'pointer-events-none absolute rounded-md border-2 border-theme-accent bg-theme-accent/15',
              zone === 'right'
                ? 'inset-y-1 right-1 left-1/2'
                : zone === 'down'
                  ? 'inset-x-1 bottom-1 top-1/2'
                  : 'inset-1'
            )}
          />
        )}
      </div>
    </section>
  )
}

/** A new shell in a group on `edge` of group `group` (a terminal's Split Terminal). */
function splitShell(group: string, edge: 'right' | 'down') {
  const s = useApp.getState()
  if (s.activeProject) {
    void s.openTerminal(s.activeProject, panelTarget(s) ?? undefined, { group, edge })
  }
}

/** What a tab shows; `compact` in a split (chats lose their full header and get a footer). */
function TabBody({
  content,
  compact,
  top,
  group
}: {
  content: TabContent
  compact: boolean
  /** Its header is the window's top bar. */
  top: boolean
  group: string
}) {
  const { t } = useTranslation()
  const session = useApp((s) =>
    content.kind === 'session' ? findSession(s, content.id) : undefined
  )
  if (content.kind === 'session' && !session) {
    return <div className="grid flex-1 place-items-center text-faint">{t('chat.emptyPick')}</div>
  }
  if (content.kind === 'browser') {
    // Keyed: a tab's page, and what was typed in its bar, are its own.
    return <BrowserTab key={content.id} tab={content} />
  }
  if (content.kind === 'graph') {
    return <GitGraph key={targetKey(content.target)} target={content.target} />
  }
  if (content.kind === 'pr') {
    return (
      <PrTab
        key={`${targetKey(content.target)}:${content.number}`}
        target={content.target}
        number={content.number}
      />
    )
  }
  if (content.kind === 'preview') {
    // Keyed, so another file starts from "loading" instead of the last one's text.
    return (
      <FilePreview
        key={`${targetKey(content.target)}:${content.path}:${!!content.markdown}`}
        target={content.target}
        path={content.path}
        markdownPreview={content.markdown}
        showChanges={content.changes}
      />
    )
  }
  /** A terminal body with this tab's split and close. */
  const terminal = (termKey: string) => (
    <TerminalView
      termKey={termKey}
      onSplit={(edge) => splitShell(group, edge)}
      onClose={() => useApp.getState().closeTab(tabKey(content))}
    />
  )
  let body
  if (content.kind === 'session' && content.view === 'cli' && compact) {
    body = terminal(`cli:${content.id}`)
  } else if (
    content.kind === 'session' ||
    content.kind === 'draft' ||
    content.kind === 'creating'
  ) {
    body = <ChatView content={content} compact={compact} top={top} />
  } else {
    body = terminal(`${content.kind}:${content.id}`)
  }
  const footer =
    content.kind === 'terminal' ||
    content.kind === 'command' ||
    (compact && content.kind === 'session')
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      {footer && <PaneFooter content={content} session={session} />}
    </>
  )
}
