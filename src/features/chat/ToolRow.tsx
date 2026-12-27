/**
 * One tool use in one line ("Read a.rs", "Ran 42 tests"), which opens to what came of it: a
 * command as a terminal, a test run as its files, a failure as its frames, an edit as its diff.
 */
import {
  Bot,
  CircleAlert,
  FileText,
  FlaskConical,
  Globe,
  Layers,
  Pencil,
  Search,
  SquareTerminal,
  Wrench,
  type LucideIcon
} from 'lucide-react'
import { useContext, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn'
import { Counts } from './ChangedFiles'
import { ChatFiles } from './chatFiles'
import { DiffCard } from './CodeBlock'
import { relativePath } from './fileTree'
import { DOT, duration } from './format'
import { outputText, parseStack, parseTests, type Frame, type TestRun } from './output'
import { PageRow } from './Sources'
import { StepRow } from './StepRow'
import { stepKind, webPages, type StepKind } from './steps'
import { diffCounts, pathOf, type Item, type ToolEntry } from './transcript'

type Diffs = Extract<Item, { kind: 'worked' }>['diffs']
const NO_DIFFS: Diffs = []
/** Output longer than this is folded behind "Show all". */
const FOLD_LINES = 40
/** The sign before a command. */
const PROMPT = '$ '

/** The icon of what a tool does. */
export const STEP_ICONS: Record<StepKind, LucideIcon> = {
  read: FileText,
  edit: Pencil,
  write: Pencil,
  run: SquareTerminal,
  search: Search,
  web: Globe,
  page: Globe,
  agent: Bot,
  other: Wrench
}

/** What a tool was asked, as a command when it is one, and what it answered. */
function ToolDetail({ tool, output }: { tool: ToolEntry; output: string }) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const lines = output.split('\n')
  const shown = all ? lines : lines.slice(0, FOLD_LINES)
  const command = stepKind(tool) === 'run'
  return (
    <div className="max-h-[320px] overflow-auto rounded-lg border border-input bg-code font-mono text-[13px]">
      <div
        className={cn(
          'px-2.5 pt-1.5 select-text',
          command ? 'whitespace-pre-wrap text-muted-foreground' : 'text-faint'
        )}
      >
        {command ? PROMPT + tool.summary : tool.name + (tool.summary && DOT + tool.summary)}
      </div>
      {!tool.summary && tool.input !== null && tool.input !== undefined && (
        <pre className="overflow-x-auto px-2.5 py-1.5 whitespace-pre-wrap text-muted-foreground select-text">
          {JSON.stringify(tool.input, null, 2)}
        </pre>
      )}
      {output && (
        <pre
          className={cn(
            'overflow-x-auto px-2.5 py-1.5 whitespace-pre-wrap select-text',
            tool.isError ? 'text-red' : 'text-foreground'
          )}
        >
          {shown.join('\n')}
        </pre>
      )}
      {!all && lines.length > FOLD_LINES && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="px-2.5 pb-1.5 text-muted-foreground hover:text-foreground"
        >
          {t('chat.showAll', { count: lines.length })}
        </button>
      )}
    </div>
  )
}

/** The files a test run names, each failed test with its error. */
function TestFiles({ run }: { run: TestRun }) {
  const { t } = useTranslation()
  return run.files.map((file) => {
    const failures = file.failures.map((f) => (
      <StepRow key={f.name} icon={CircleAlert} title={f.name} hint={f.name} tone="error" open>
        {f.error && (
          <pre className="font-mono text-[12px] whitespace-pre-wrap text-red select-text">
            {f.error}
          </pre>
        )}
      </StepRow>
    ))
    return file.name ? (
      <StepRow
        key={file.name}
        icon={FileText}
        title={file.name}
        tone={file.failed ? 'error' : undefined}
        detail={failures.length > 0 && t('chat.failedCount', { n: failures.length })}
        open
      >
        {failures.length > 0 && failures}
      </StepRow>
    ) : (
      failures
    )
  })
}

/** Where a failure went through the code: the project's own files, then the libraries' folded. */
function Frames({ frames }: { frames: Frame[] }) {
  const { t } = useTranslation()
  const files = useContext(ChatFiles)
  const libraries = frames.filter((f) => !f.own)
  const where = (f: Frame) => `${relativePath(files?.root, f.path) ?? f.path}:${f.line}`
  return (
    <>
      {frames
        .filter((f) => f.own)
        .map((f, i) => {
          const path = relativePath(files?.root, f.path)
          return (
            <StepRow
              // The same place can come twice in one failure.
              // oxlint-disable-next-line react/no-array-index-key
              key={i}
              icon={FileText}
              title={where(f)}
              detail={f.name}
              hint={f.path}
              onClick={files && path !== null ? () => files.open(path, f.line) : undefined}
            />
          )
        })}
      {libraries.length > 0 && (
        <StepRow icon={Layers} title={t('chat.libraryFrames', { count: libraries.length })}>
          <pre className="overflow-x-auto font-mono text-[12px] text-muted-foreground select-text">
            {libraries.map((f) => `${where(f)} ${f.name}`).join('\n')}
          </pre>
        </StepRow>
      )}
    </>
  )
}

/** What a tool worked on: its file from the project's folder, a page's address, or its summary. */
function useSubject(tool: ToolEntry): string {
  const root = useContext(ChatFiles)?.root
  const path = pathOf(tool.input)
  return path && !['search', 'run', 'other'].includes(stepKind(tool))
    ? (relativePath(root, path) ?? tool.summary)
    : tool.summary.replace(/^https?:\/\//, '')
}

/** The line. `running`: its turn still is, so a tool with no result is at work. */
export function ToolRow({
  tool,
  diffs = NO_DIFFS,
  running
}: {
  tool: ToolEntry
  diffs?: Diffs
  running?: boolean
}) {
  const { t } = useTranslation()
  const kind = stepKind(tool)
  const name = useSubject(tool)
  const output = useMemo(() => outputText(tool.output), [tool.output])
  const run = useMemo(() => (kind === 'run' ? parseTests(output) : null), [kind, output])
  const stack = useMemo(
    () => (tool.isError && !run ? parseStack(output) : null),
    [tool.isError, run, output]
  )
  const detail = <ToolDetail tool={tool} output={output} />
  const words = name
    ? t(`chat.did.${kind}`, { name: kind === 'other' ? tool.name + DOT + name : name })
    : t('chat.did.other', { name: tool.name })
  const tone = tool.isError ? 'error' : undefined

  if (running && tool.ms === undefined) {
    return (
      <StepRow
        icon={STEP_ICONS[kind]}
        title={kind === 'other' ? words : t(`chat.step.${kind}`, { name })}
        tone="running"
      />
    )
  }
  if (run) {
    const parts = [
      run.failed > 0 && t('chat.failedCount', { n: run.failed }),
      run.skipped > 0 && t('chat.skippedCount', { n: run.skipped })
    ]
    return (
      <StepRow
        icon={FlaskConical}
        title={t('chat.testsRan', { count: run.total })}
        detail={parts.filter(Boolean).join(DOT)}
        tone={run.failed > 0 ? 'error' : undefined}
        open={run.failed > 0}
      >
        <TestFiles run={run} />
        <StepRow icon={SquareTerminal} title={words}>
          {detail}
        </StepRow>
      </StepRow>
    )
  }
  if (stack) {
    return (
      <StepRow
        icon={STEP_ICONS[kind]}
        title={t('chat.did.failed', { error: stack.error })}
        hint={stack.error}
        tone="error"
        open
      >
        <Frames frames={stack.frames} />
        <StepRow icon={STEP_ICONS[kind]} title={words}>
          {detail}
        </StepRow>
      </StepRow>
    )
  }
  const changed = diffs.map((d) => diffCounts(d.unified))
  const pages = kind === 'web' ? webPages(output) : []
  return (
    <StepRow
      icon={STEP_ICONS[kind]}
      title={words}
      hint={pathOf(tool.input) || tool.summary}
      tone={tone}
      detail={
        changed.length ? (
          <span className="flex gap-1.5">
            <Counts
              added={changed.reduce((n, c) => n + c.added, 0)}
              removed={changed.reduce((n, c) => n + c.removed, 0)}
            />
          </span>
        ) : (
          kind === 'run' && (tool.ms ?? 0) >= 1000 && duration(tool.ms ?? 0)
        )
      }
    >
      {diffs.length
        ? diffs.map((d) => <DiffCard key={d.key} path={d.path} unified={d.unified} />)
        : pages.length
          ? pages.map((page) => <PageRow key={page.url} page={page} />)
          : detail}
    </StepRow>
  )
}
