/**
 * The main area: the active project's tab groups, laid out by its split tree
 * (Orca's tab model, spec item 3.11), with a divider between the two sides of
 * each split and the compare bar under them while a compare is open. At phone
 * width only the focused group shows. A single group's strip is the window's
 * top bar; with splits a header-row-tall row above them drags the window and
 * sits under the fixed window buttons. Also owns the tab keys: ⌘⇧] / ⌘⇧[
 * next / previous tab, ⌘⌥] / ⌘⌥[ the same kind, Ctrl-Tab the last one used
 * (Ctrl for ⌘ off macOS); and ⇧⌘J (Ctrl-Shift-F11), which continues the
 * shown chat in a terminal, or a terminal's in a chat.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useBreakpoint } from '../../lib/breakpoint'
import { pressed, type KeyCommand } from '../../lib/keyboard/shortcuts'
import { activeLayout, compareOpen, findSession, focusedContent, useApp } from '../../stores/app'
import type { LayoutNode } from '../../stores/layout'
import { Empty } from '../chat/ChatView'
import { CompareBar } from '../compare/CompareBar'
import i18n from '../../i18n'
import { Pane } from './Pane'
import { canContinue } from './SessionTabItems'

/** The keys that step through tabs: which way, and whether only tabs of the same kind count. */
const STEPS: [KeyCommand, 1 | -1, boolean][] = [
  ['nextTab', 1, false],
  ['previousTab', -1, false],
  ['nextSameTab', 1, true],
  ['previousSameTab', -1, true]
]
/** A keyboard nudge of a divider. */
const STEP = 0.05

/** Continues the focused chat in the other form, if it can now. */
function continueShown() {
  const app = useApp.getState()
  const shown = focusedContent(app)
  const session = shown?.kind === 'session' ? findSession(app, shown.id) : undefined
  if (shown?.kind === 'session' && session && canContinue(session, shown.view)) {
    return app.continueIn(session.id, shown.view === 'cli' ? 'chat' : 'cli')
  }
  if (session?.status === 'running') {
    toast(i18n.t('panes.stopFirst'), { id: 'panes.stopFirst' })
  }
}

/** The tab keys, while the work screen shows. */
function useTabKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const app = useApp.getState()
      if (pressed('recentTab', e)) {
        e.preventDefault()
        return app.recentTab()
      }
      if (pressed('rightPanel', e)) {
        e.preventDefault()
        return app.toggleRightPanel()
      }
      if (pressed('stopAgent', e)) {
        e.preventDefault()
        const shown = focusedContent(app)
        return void (shown?.kind === 'session' && app.stop(shown.id))
      }
      if (pressed('continueIn', e)) {
        e.preventDefault()
        return void continueShown()
      }
      const go = STEPS.find(([id]) => pressed(id, e))
      if (go) {
        e.preventDefault()
        app.cycleTab(go[1], go[2])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/** The main area. */
export function PaneGrid() {
  const { t } = useTranslation()
  const hasProjects = useApp((s) => s.projects.length > 0)
  const addProject = useApp((s) => s.addProject)
  const layout = useApp(activeLayout)
  const comparing = useApp(compareOpen)
  // The phone layout has its own title strip.
  const phone = useBreakpoint() === 'phone'
  useTabKeys()
  if (!hasProjects) {
    return (
      <Empty
        text={t('chat.emptyNoProjects')}
        action={{ label: t('sidebar.addProject'), run: () => void addProject() }}
      />
    )
  }
  const single = 'group' in layout.root
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* With splits this row is the top bar: it drags the window and holds the fixed
          window buttons (WindowButtons). */}
      {!single && !phone && (
        <div data-tauri-drag-region className="h-app-header flex-none border-b border-border" />
      )}
      <div className="flex min-h-0 flex-1">
        {phone ? (
          <Pane id={layout.focus} top={false} several={!single} />
        ) : (
          <Node node={layout.root} path="" single={single} />
        )}
      </div>
      {comparing && <CompareBar />}
    </div>
  )
}

/** A node of the split tree: a group, or two sides with a divider. */
function Node({ node, path, single }: { node: LayoutNode; path: string; single: boolean }) {
  if ('group' in node) {
    return <Pane id={node.group} top={single} several={!single} />
  }
  const row = node.dir === 'row'
  return (
    <div className={row ? 'flex min-h-0 min-w-0 flex-1' : 'flex min-h-0 min-w-0 flex-1 flex-col'}>
      <div className="flex min-h-0 min-w-0" style={{ flex: `0 0 ${node.ratio * 100}%` }}>
        <Node node={node.a} path={`${path}a`} single={single} />
      </div>
      <Divider path={path} row={row} ratio={node.ratio} />
      <div className="flex min-h-0 min-w-0 flex-1">
        <Node node={node.b} path={`${path}b`} single={single} />
      </div>
    </div>
  )
}

/**
 * The line between a split's sides: 1px drawn, a 7px grab area, highlighted
 * after a 200ms hover (spec §4.1). Drag it, or use the arrow keys.
 */
function Divider({ path, row, ratio }: { path: string; row: boolean; ratio: number }) {
  const { t } = useTranslation()
  const setRatio = useApp((s) => s.setSplitRatio)
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div
      ref={ref}
      role="separator"
      tabIndex={0}
      aria-label={t('tabs.divider')}
      aria-orientation={row ? 'vertical' : 'horizontal'}
      aria-valuemin={10}
      aria-valuemax={90}
      aria-valuenow={Math.round(ratio * 100)}
      onKeyDown={(e) => {
        const less = row ? 'ArrowLeft' : 'ArrowUp'
        const more = row ? 'ArrowRight' : 'ArrowDown'
        if (e.key === less || e.key === more) {
          e.preventDefault()
          setRatio(path, Math.round((ratio + (e.key === more ? STEP : -STEP)) * 100) / 100)
        }
      }}
      onPointerDown={(e) => {
        const parent = ref.current?.parentElement
        if (!parent || e.button !== 0) {
          return
        }
        e.preventDefault()
        const box = parent.getBoundingClientRect()
        const move = (m: PointerEvent) =>
          setRatio(
            path,
            row ? (m.clientX - box.left) / box.width : (m.clientY - box.top) / box.height
          )
        const up = () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      }}
      className={
        row
          ? 'group relative z-10 -mx-[3px] w-[7px] flex-none cursor-col-resize'
          : 'group relative z-10 -my-[3px] h-[7px] flex-none cursor-row-resize'
      }
    >
      <div
        className={`${row ? 'absolute inset-y-0 left-[3px] w-px' : 'absolute inset-x-0 top-[3px] h-px'} bg-border transition-colors delay-0 group-hover:bg-theme-accent group-hover:delay-200 group-focus-visible:bg-theme-accent`}
      />
    </div>
  )
}
