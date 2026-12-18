/**
 * A file shown in a right panel tab, read-only and beside the chat (never in
 * its place): a header with the path and "Open in {editor}", then the
 * file's diff when git sees changes in it, else its text in a read-only code
 * editor (Monaco, loaded the first time a file opens). A Markdown file shows
 * formatted (Tiptap) with a Source/Preview toggle, as Orca's file header has.
 */
import { lazy, Suspense, useEffect, useState } from 'react'
import { CodeIcon, EyeIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group'
import { Tip } from '../../components/ui/tooltip'
import * as api from '../../lib/api'
import type { FileDiff, GitTarget } from '../../lib/api'
import { targetKey, useApp } from '../../stores/app'
import { DiffBlock } from '../chat/CodeBlock'
import { useEditor } from '../sidebar/OpenInEditor'

/** Monaco and its workers are big: they load with the first file shown. */
const CodeEditor = lazy(() => import('../../components/editor/CodeEditor'))
/** Tiptap and KaTeX load with the first Markdown file shown. */
const MarkdownView = lazy(() => import('../../components/editor/MarkdownView'))

/** Whether a path is a Markdown file (shown formatted by default). */
const isMarkdown = (path: string) => /\.(md|markdown|mdx)$/i.test(path)

/** How a Markdown file is shown. */
type Mode = 'preview' | 'source'

/** What was read: a diff, the text, or null when the file can't be previewed. */
type Body = { diff: string } | { text: string } | null

/** A review diff's chunks as one unified diff, for `DiffBlock`. */
function unified(d: FileDiff): string {
  return d.hunks.flatMap((h) => [h.header, ...h.lines.map((l) => l.kind + l.text)]).join('\n')
}

/** Props: the folder and the file (a `/` path relative to it). */
type Props = { target: GitTarget; path: string }

/** The preview of one file. */
export function FilePreview({ target, path }: Props) {
  const { t } = useTranslation()
  const key = targetKey(target)
  // Whether git sees changes in the file: then its diff is what's worth showing.
  const changed = useApp((s) => {
    const st = s.git[key]
    return !!st && st !== 'loading' && st.files.some((f) => f.path === path)
  })
  const editor = useEditor()
  const [body, setBody] = useState<Body | undefined>(undefined)
  const [mode, setMode] = useState<Mode>('preview')
  const markdown = isMarkdown(path) && !!body && 'text' in body

  useEffect(() => {
    let live = true
    const read: Promise<Body> = changed
      ? api.reviewDiff(target, path).then((d) => (d.binary ? null : { diff: unified(d) }))
      : api.filesRead(target, path).then((text) => ({ text }))
    read.catch(() => null).then((b) => live && setBody(b))
    return () => {
      live = false
    }
    // `target` is the same folder as long as its key is.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key, path, changed])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1.5 border-b border-border px-2 py-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={path}>
          {path}
        </span>
        {markdown && <ModeToggle mode={mode} onChange={setMode} />}
        {editor.current && (
          <button
            type="button"
            onClick={() => void editor.open(target, path)}
            className="flex-none rounded-md px-1.5 py-0.5 text-[12.5px] text-muted-foreground hover:bg-default hover:text-foreground"
          >
            {t('sidebar.openIn', { name: editor.current.name })}
          </button>
        )}
      </div>
      {body && 'text' in body ? (
        // The editor scrolls itself and draws to the panel's edges.
        <div className="min-h-0 flex-1">
          <Suspense fallback={<Loading />}>
            {markdown && mode === 'preview' ? (
              <MarkdownView target={target} path={path} value={body.text} />
            ) : (
              <CodeEditor path={path} value={body.text} />
            )}
          </Suspense>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {body === undefined ? (
            <Loading />
          ) : body === null ? (
            <p className="px-1.5 text-[13px] text-muted-foreground">{t('changes.noPreview')}</p>
          ) : (
            <DiffBlock path={path} unified={body.diff} />
          )}
        </div>
      )}
    </div>
  )
}

/** Orca's Source/Preview toggle: two icon buttons, the shown one pressed. */
function ModeToggle({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  const { t } = useTranslation()
  const items: [Mode, string, typeof CodeIcon][] = [
    ['source', t('changes.source'), CodeIcon],
    ['preview', t('changes.preview'), EyeIcon]
  ]
  return (
    <ToggleGroup
      type="single"
      size="sm"
      variant="outline"
      aria-label={t('changes.viewMode')}
      value={mode}
      // Radix gives '' when the pressed item is clicked again; keep the current mode then.
      onValueChange={(v) => v && onChange(v as Mode)}
      className="h-[23px] flex-none"
    >
      {items.map(([value, label, Icon]) => (
        <Tip key={value} label={label}>
          <ToggleGroupItem
            value={value}
            aria-label={label}
            className="h-[23px] min-w-[24px] px-2 data-[state=on]:border-foreground/20 data-[state=on]:bg-foreground/10 data-[state=on]:text-foreground"
          >
            <Icon className="size-3.5" />
          </ToggleGroupItem>
        </Tip>
      ))}
    </ToggleGroup>
  )
}

/** Shown while the file or the editor loads. */
function Loading() {
  const { t } = useTranslation()
  return <p className="p-2 px-3.5 text-[13px] text-faint">{t('chat.mention.loading')}</p>
}
