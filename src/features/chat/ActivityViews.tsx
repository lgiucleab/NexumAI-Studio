/**
 * The work beside a chat (Phase 4 §6.2.10): the checklist and the strip of what runs in the
 * background, both above the composer, and the subagents' rows, which open their transcripts.
 */
import {
  Activity as Pulse,
  Check,
  ChevronDown,
  ChevronLeft,
  Circle,
  ListTodo,
  X
} from 'lucide-react'
import { createContext, useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { create } from 'zustand'
import { LoadingSpinner } from '../../components/ui/LoadingSpinner'
import { cn } from '../../lib/cn'
import type { Step, Subagent, Task } from './activity'
import { DOT, minutes } from './format'
import { displayModel } from './modelName'

/** Which subagent's transcript each chat shows, by chat; none = the chat itself. */
export const useAgentView = create<{
  open: Record<string, string>
  /** Shows `agent`'s transcript in the chat, or the chat itself again. */
  show: (sessionId: string, agent: string | null) => void
}>()((set) => ({
  open: {},
  show: (sessionId, agent) =>
    set((s) => {
      const { [sessionId]: _, ...rest } = s.open
      return { open: agent ? { ...rest, [sessionId]: agent } : rest }
    })
}))

/** The subagents of the chat being drawn, and the checklist of each plan, by its request. */
export const ChatAgents = createContext<{
  agents: Subagent[]
  plans: Record<string, Step[]>
  onOpen: (id: string) => void
}>({
  agents: [],
  plans: {},
  onOpen: () => {}
})

const BOX =
  'mx-auto mb-2 w-[calc(100%-36px)] max-w-(--chat-content-max-width) rounded-[12px] border border-input bg-background-secondary px-3 py-1.5 text-[13px]'

/** The time now, renewed every second while `ticking`. */
export function useSeconds(ticking: boolean): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!ticking) {
      return
    }
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [ticking])
  return now
}

/** A mark for something waiting, running or over. */
function Mark({ state }: { state: Step['state'] | Subagent['state'] }) {
  switch (state) {
    case 'running':
      return <LoadingSpinner className="size-3.5 flex-none text-theme-accent" />
    case 'done':
      return <Check aria-hidden className="size-3.5 flex-none text-green" />
    case 'pending':
      return <Circle aria-hidden className="size-3.5 flex-none text-faint" />
    default:
      return (
        <X aria-hidden className={cn('size-3.5 flex-none', state === 'failed' && 'text-red')} />
      )
  }
}

/** What a subagent is called: "Explore: find every login call". */
export function useAgentName(agent: Subagent): string {
  const { t } = useTranslation()
  const title = agent.title || agent.prompt.split('\n')[0] || t('chat.activity.agent')
  return agent.type ? `${agent.type}: ${title}` : title
}

/** One subagent: its state, its name, its model and how long it has worked. */
export function AgentRow({
  agent,
  onOpen,
  className
}: {
  agent: Subagent
  onOpen: () => void
  className?: string
}) {
  const { t } = useTranslation()
  const running = agent.state === 'running'
  const now = useSeconds(running)
  const name = useAgentName(agent)
  const time = minutes((agent.to ?? now) - agent.from)
  const about = running
    ? agent.model && displayModel(null, agent.model)
    : t(`chat.activity.${agent.state}`)
  return (
    <button
      type="button"
      onClick={onOpen}
      title={t('chat.activity.open')}
      className={cn(
        'flex w-full min-w-0 items-center gap-2 rounded-[6px] px-1 py-1 text-left text-[13px] hover:bg-accent',
        className
      )}
    >
      <Mark state={agent.state} />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="flex-none text-[12px] text-muted-foreground tabular-nums">
        {[about, time].filter(Boolean).join(DOT)}
      </span>
    </button>
  )
}

/** The subagents a turn started, under its "Worked for" line. */
export function AgentRows({ ids }: { ids: string[] }) {
  const { agents, onOpen } = useContext(ChatAgents)
  const mine = agents.filter((a) => ids.includes(a.id))
  if (mine.length === 0) {
    return null
  }
  return (
    <div className="mt-2 max-w-[560px] rounded-[10px] border border-input bg-background-secondary p-1">
      {mine.map((a) => (
        <AgentRow key={a.id} agent={a} onOpen={() => onOpen(a.id)} />
      ))}
    </div>
  )
}

/** The bar over a subagent's transcript, which leads back to the chat. */
export function AgentBar({ agent, onBack }: { agent: Subagent; onBack: () => void }) {
  const { t } = useTranslation()
  const name = useAgentName(agent)
  return (
    <div className="flex flex-none items-center gap-2 border-b border-border px-4 py-1.5 text-[13px]">
      <button
        type="button"
        onClick={onBack}
        className="flex flex-none items-center gap-1 rounded-[6px] px-1.5 py-1 hover:bg-accent"
      >
        <ChevronLeft aria-hidden className="size-3.5" />
        {t('chat.activity.back')}
        <kbd className="ml-1 text-[12px] text-faint">{t('chat.activity.esc')}</kbd>
      </button>
      <span className="min-w-0 truncate text-muted-foreground">{name}</span>
    </div>
  )
}

/** Steps of a checklist, each with its state. */
export function StepMarks({ steps }: { steps: Step[] }) {
  const { t } = useTranslation()
  return (
    <ul>
      {steps.map((s, i) => (
        // A step has no id of its own, and its place is what it is.
        // oxlint-disable-next-line react/no-array-index-key
        <li key={i} className="flex items-center gap-2 py-[3px]">
          <Mark state={s.state} />
          <span
            className={cn('min-w-0 truncate', s.state === 'done' && 'text-muted-foreground')}
            title={s.text}
          >
            {s.text}
          </span>
          <span className="sr-only">{t(`chat.activity.${s.state}`)}</span>
        </li>
      ))}
    </ul>
  )
}

/** The agent's checklist, open until folded: what is left, then what is done. */
export function ProgressPanel({ steps }: { steps: Step[] }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const done = steps.filter((s) => s.state === 'done')
  const left = steps.filter((s) => s.state !== 'done')
  return (
    <section aria-label={t('chat.activity.progress')} className={BOX}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-6 w-full items-center gap-2 text-left"
      >
        <ListTodo aria-hidden className="size-3.5 text-muted-foreground" />
        <b className="font-semibold">{t('chat.activity.toDo', { n: left.length })}</b>
        <span className="text-muted-foreground">
          {t('chat.activity.completed', { n: done.length })}
        </span>
        <ChevronDown
          aria-hidden
          className={cn('ml-auto size-3.5 transition-transform', !open && '-rotate-90')}
        />
      </button>
      {open && (
        <div className="max-h-[180px] overflow-y-auto pb-0.5">
          <StepMarks steps={[...left, ...done]} />
        </div>
      )}
    </section>
  )
}

const KINDS = ['agent', 'shell', 'monitor', 'other'] as const

/** What still runs, counted by kind; a click lists it. */
export function BackgroundStrip({
  tasks,
  agents,
  onOpen
}: {
  tasks: Task[]
  agents: Subagent[]
  onOpen: (agent: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const counts = KINDS.map((kind) => ({ kind, n: tasks.filter((x) => x.kind === kind).length }))
  return (
    <section aria-label={t('chat.activity.background')} className={BOX}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-6 w-full items-center gap-2 text-left text-muted-foreground"
      >
        <Pulse aria-hidden className="size-3.5 text-theme-accent" />
        {counts
          .filter((c) => c.n > 0)
          .map((c) => t(`chat.activity.count.${c.kind}`, { n: c.n }))
          .join(DOT)}
        <ChevronDown
          aria-hidden
          className={cn('ml-auto size-3.5 transition-transform', !open && '-rotate-90')}
        />
      </button>
      {open && (
        <div className="max-h-[180px] overflow-y-auto pb-0.5">
          {tasks.map((task) => {
            const agent = agents.find((a) => a.id === task.agent)
            return agent ? (
              <AgentRow key={task.id} agent={agent} onOpen={() => onOpen(agent.id)} />
            ) : (
              <TaskRow key={task.id} task={task} />
            )
          })}
        </div>
      )}
    </section>
  )
}

/** One shell or monitor still running. */
function TaskRow({ task }: { task: Task }) {
  const { t } = useTranslation()
  const now = useSeconds(true)
  return (
    <div className="flex items-center gap-2 px-1 py-1">
      <Mark state="running" />
      <span className="min-w-0 flex-1 truncate">
        {task.title || t(`chat.activity.kind.${task.kind}`)}
      </span>
      <span className="flex-none text-[12px] text-muted-foreground tabular-nums">
        {minutes(now - task.from)}
      </span>
    </div>
  )
}
