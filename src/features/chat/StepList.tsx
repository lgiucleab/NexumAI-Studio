/** The steps inside a turn: its thoughts, its tools (looking ones together) and its subagents. */
import { Bot, Lightbulb, MessageSquareText, Search } from 'lucide-react'
import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { ChatAgents, useAgentName, useSeconds } from './ActivityViews'
import { agentTranscript, type Subagent } from './activity'
import { DiffCard } from './CodeBlock'
import { DOT, duration } from './format'
import { Markdown } from './Markdown'
import { StepRow } from './StepRow'
import { groupSteps } from './steps'
import { ToolRow } from './ToolRow'
import type { Item, Thought } from './transcript'

type Worked = Extract<Item, { kind: 'worked' }>

/** What the agent thought: open while it thinks, then one line. */
function ThoughtRow({ thought }: { thought: Thought }) {
  const { t } = useTranslation()
  return (
    <StepRow
      icon={Lightbulb}
      title={
        thought.live
          ? t('chat.thinking')
          : (thought.ms ?? 0) < 1000
            ? t('chat.thought')
            : t('chat.thoughtFor', { duration: duration(thought.ms ?? 0) })
      }
      tone={thought.live ? 'running' : undefined}
      open={thought.live}
    >
      {/* Summaries mark their titles in bold; here all of it is quiet text. */}
      <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-muted-foreground select-text">
        {thought.text.replaceAll('**', '').trim()}
      </p>
    </StepRow>
  )
}

/** One subagent: its steps and its answer, and the way to its whole transcript. */
function AgentStep({ agent }: { agent: Subagent }) {
  const { t } = useTranslation()
  const { onOpen } = useContext(ChatAgents)
  const running = agent.state === 'running'
  const now = useSeconds(running)
  const name = useAgentName(agent)
  const over = agent.state !== 'running' && agent.state !== 'done'
  return (
    <StepRow
      icon={Bot}
      title={t('chat.did.agent', { name })}
      tone={running ? 'running' : agent.state === 'failed' ? 'error' : undefined}
      detail={[over && t(`chat.activity.${agent.state}`), duration((agent.to ?? now) - agent.from)]
        .filter(Boolean)
        .join(DOT)}
    >
      <AgentWork agent={agent} />
      <StepRow
        icon={MessageSquareText}
        title={t('chat.activity.open')}
        onClick={() => onOpen(agent.id)}
      />
    </StepRow>
  )
}

/** What a subagent did and said last; built only while its row is open. */
function AgentWork({ agent }: { agent: Subagent }) {
  const items = agentTranscript(agent)
  const said = items.findLast((i) => i.kind === 'text')
  return (
    <>
      {items.map((i) => i.kind === 'worked' && <StepList key={i.key} item={i} />)}
      {said?.kind === 'text' && <Markdown text={said.text} />}
    </>
  )
}

/** Every step of a turn, in order. */
export function StepList({ item }: { item: Worked }) {
  const { t } = useTranslation()
  const { agents } = useContext(ChatAgents)
  const mine = agents.filter((a) => item.agents?.includes(a.id))
  const tools = new Set(item.tools.map((x) => x.id))
  return (
    <>
      {groupSteps(item).map((step) => {
        if (step.kind === 'thought') {
          return <ThoughtRow key={step.thought.key} thought={step.thought} />
        }
        if (step.kind === 'look') {
          const working = item.running && step.tools.some((x) => x.ms === undefined)
          return (
            <StepRow
              key={step.tools[0].id}
              icon={Search}
              title={t('chat.did.look')}
              tone={working ? 'running' : undefined}
              detail={t('chat.steps', { count: step.tools.length })}
            >
              {step.tools.map((tool) => (
                <ToolRow key={tool.id} tool={tool} running={item.running} />
              ))}
            </StepRow>
          )
        }
        const { tool } = step
        const agent = mine.find((a) => a.id === tool.id)
        return agent ? (
          <AgentStep key={tool.id} agent={agent} />
        ) : (
          <ToolRow
            key={tool.id}
            tool={tool}
            diffs={item.diffs.filter((d) => d.tool === tool.id)}
            running={item.running}
          />
        )
      })}
      {item.diffs
        .filter((d) => !d.tool)
        .map((d) => (
          <DiffCard key={d.key} path={d.path} unified={d.unified} />
        ))}
      {mine
        .filter((a) => !tools.has(a.id))
        .map((a) => (
          <AgentStep key={a.id} agent={a} />
        ))}
    </>
  )
}
