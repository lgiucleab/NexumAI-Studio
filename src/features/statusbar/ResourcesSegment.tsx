/**
 * The status bar's memory in use, and its panel (Phase 4 §6.9.5, Orca's Resource Manager): the
 * app, each chat and each terminal with its processor share and memory, and End, which asks first.
 */
import { Activity } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { ptyKill, type Resources } from '../../lib/api'
import { fileSize } from '../../lib/format'
import { toastError } from '../../lib/toast'
import { findSession, useApp } from '../../stores/app'
import type { TabContent } from '../../stores/layout'
import { useTabLabel } from '../panes/useTabLabel'
import { ConfirmDialog, type Confirm } from '../scm/ConfirmDialog'
import { terminals } from '../terminals/registry'
import { measure, useResources, watchResources } from './resources'

/** Minutes without work before a chat is called idle. */
const IDLE_AFTER = 5

/** The columns of the panel: what, CPU, memory, End. */
const COLUMNS = 'grid grid-cols-[1fr_3rem_4.5rem_4rem] items-center gap-2 px-3'

/** What one thing uses. */
type Load = Resources['app']

/** A processor share as text: "18%". */
const share = (cpu: number) => `${Math.round(cpu)}%`

/** "12 min", "2 h", in the app's language. */
function duration(minutes: number, language: string): string {
  const [n, unit] = minutes < 60 ? [minutes, 'minute'] : [Math.floor(minutes / 60), 'hour']
  return new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'short' }).format(n)
}

/** One thing that runs: a chat's agent or a terminal. */
type Item = {
  id: string
  /** What its tab shows; null for a terminal of another window. */
  content: TabContent | null
  folder?: string
  idle?: number | null
  load: Load
  /** Ends it. */
  end: () => Promise<unknown>
}

/** What a terminal's key stands for, as its tab knows it. */
function contentOf(key: string | undefined): TabContent | null {
  const [kind, id] = key?.split(/:(.*)/) ?? []
  switch (kind) {
    case 'cli':
      return { kind: 'session', id, view: 'cli' }
    case 'terminal':
    case 'command':
      return { kind, id }
    default:
      return null
  }
}

/** The running chats and terminals, the biggest first. */
function useItems(): Item[] {
  const now = useResources((s) => s.now)
  if (!now) {
    return []
  }
  const app = useApp.getState()
  const chats = now.chats.map((c): Item => ({
    id: c.sessionId,
    content: { kind: 'session', id: c.sessionId, view: 'chat' },
    idle: c.idle,
    load: c.load,
    end: () => app.stop(c.sessionId)
  }))
  const others = now.terminals.map((x): Item => {
    const key = terminals.keyOf(x.id)
    const content = contentOf(key)
    return {
      id: x.id,
      content,
      folder: x.folder,
      load: x.load,
      end: () =>
        content?.kind === 'session'
          ? app.closeCli(content.id)
          : key
            ? terminals.kill(key)
            : ptyKill(x.id)
    }
  })
  return [...chats, ...others].toSorted((a, b) => b.load.memory - a.load.memory)
}

/** One line: its name, what is known of it, its figures, and End. */
function Row({ item, onEnd }: { item: Item; onEnd: (c: Confirm) => void }) {
  const { t, i18n } = useTranslation()
  const chat = item.content?.kind === 'session'
  const tab = useTabLabel(item.content ?? { kind: 'terminal', id: '' })
  const project = useApp((s) => {
    const session = chat && item.content && 'id' in item.content && findSession(s, item.content.id)
    return session ? s.projects.find((p) => p.id === session.projectId)?.name : item.folder
  })
  const name = tab.label || t('statusBar.resources.chat')
  const facts = [
    chat ? tab.kind : t('statusBar.resources.terminal'),
    project,
    !chat && t('statusBar.resources.programs', { n: item.load.programs }),
    (item.idle ?? 0) >= IDLE_AFTER &&
      t('statusBar.resources.idle', { time: duration(item.idle ?? 0, i18n.language) })
  ]
  /** Asks, then ends it and measures again. */
  const ask = () =>
    onEnd({
      title: t('statusBar.resources.ask'),
      text: t(chat ? 'statusBar.resources.askChat' : 'statusBar.resources.askTerminal'),
      detail: name,
      confirm: t('statusBar.resources.end'),
      cancel: t('statusBar.resources.cancel'),
      danger: true,
      run: () => void item.end().then(measure, toastError)
    })
  return (
    <li className={`${COLUMNS} border-t border-border py-1.5`}>
      <span className="min-w-0">
        <span className="block truncate">{name}</span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {facts.filter(Boolean).join(' · ')}
        </span>
      </span>
      <Figures load={item.load} />
      <button
        type="button"
        aria-label={t('statusBar.resources.endOf', { name })}
        className="h-6 justify-self-end truncate rounded px-1.5 hover:bg-accent"
        onClick={ask}
      >
        {t('statusBar.resources.end')}
      </button>
    </li>
  )
}

/** The CPU and memory columns. */
function Figures({ load }: { load: Load }) {
  return (
    <>
      <span className="text-right tabular-nums">{share(load.cpu)}</span>
      <span className="text-right tabular-nums">{fileSize(load.memory)}</span>
    </>
  )
}

/** The panel's inside; it measures every 2 s while it is there. */
function Panel({ total, onEnd }: { total: string; onEnd: (c: Confirm) => void }) {
  const { t } = useTranslation()
  const { now, error } = useResources()
  const items = useItems()
  useEffect(watchResources, [])
  return (
    <>
      <div className="flex items-center gap-1.5 border-b border-border px-3 py-1.5 text-[11px]">
        <Activity className="size-3" />
        {t('statusBar.resources.title')}
        <span className="ml-auto text-muted-foreground tabular-nums">{total}</span>
      </div>
      {error && <p className="px-3 py-2 text-[11px] text-muted-foreground">{error}</p>}
      {now ? (
        <>
          <div className={`${COLUMNS} py-1 text-[11px] text-muted-foreground`}>
            <span>{t('statusBar.resources.what')}</span>
            <span className="text-right">{t('statusBar.resources.cpu')}</span>
            <span className="text-right">{t('statusBar.resources.memory')}</span>
          </div>
          <ul className="max-h-[24rem] overflow-y-auto">
            <li className={`${COLUMNS} border-t border-border py-1.5`}>
              <span className="min-w-0">
                <span className="block truncate">{t('app.title')}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {t('statusBar.resources.app')}
                </span>
              </span>
              <Figures load={now.app} />
            </li>
            {items.map((item) => (
              <Row key={item.id} item={item} onEnd={onEnd} />
            ))}
          </ul>
        </>
      ) : (
        !error && (
          <p className="px-3 py-3 text-muted-foreground">{t('statusBar.resources.measuring')}</p>
        )
      )}
      <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
        {t('statusBar.resources.note')}
      </p>
    </>
  )
}

/** The figure in the bar and its panel. */
export function ResourcesSegment() {
  const { t } = useTranslation()
  const now = useResources((s) => s.now)
  const open = useResources((s) => s.open)
  const setOpen = (o: boolean) => useResources.setState({ open: o })
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const loads = now
    ? [now.app, ...now.chats.map((c) => c.load), ...now.terminals.map((x) => x.load)]
    : []
  const memory = now ? fileSize(loads.reduce((sum, l) => sum + l.memory, 0)) : '…'
  const cpu = share(loads.reduce((sum, l) => sum + l.cpu, 0))
  const label = t('statusBar.resources.aria', { memory })
  return (
    <>
      {/* The question opens over the panel, which stays. */}
      <Popover open={open} onOpenChange={(o) => (o || !confirm) && setOpen(o)}>
        <PopoverTrigger
          data-bar-exempt
          aria-label={label}
          title={label}
          className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded px-1 hover:bg-accent/70"
        >
          <Activity className="-mx-0.5 size-3" />
          <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
            {memory}
          </span>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          align="end"
          sideOffset={8}
          className="w-[26rem] p-0 text-xs"
          data-bar-exempt
        >
          <Panel
            total={now ? t('statusBar.resources.total', { memory, cpu }) : ''}
            onEnd={setConfirm}
          />
        </PopoverContent>
      </Popover>
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </>
  )
}
