/**
 * A file shown in a right panel tab, read-only and beside the chat (never in
 * its place): a header with the path and "Open in {editor}", then the
 * file's diff when git sees changes in it, else its text in a read-only code
 * editor (Monaco, loaded the first time a file opens). A Markdown file opens in
 * the Rich Editor (Tiptap) with Orca's Source/Rich Editor toggle, and "Open
 * Markdown Preview" opens it in a preview tab (react-markdown, with Contents).
 */
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { CodeIcon, EyeIcon, ListTreeIcon, PencilIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group'
import { Tip } from '../../components/ui/tooltip'
import * as api from '../../lib/api'
import { cn } from '../../lib/utils'
import type { GitTarget } from '../../lib/api'
import { targetKey, useApp } from '../../stores/app'
import { DiffView } from '../../components/diff'
import { isMermaidFile, MermaidFile } from '../../components/diagrams'
import { hunkPatch } from '../../components/diff/patch'
import { addToChat } from '../chat/addToChat'
import { SelectionQuote } from '../chat/SelectionQuote'
import { Pictures, isPicture } from '../review/Pictures'
import { useEditor } from '../sidebar/OpenInEditor'
import { DelayedLoadingStatus } from '../../components/ui/DelayedLoadingStatus'

/** Monaco and its workers are big: they load with the first file shown. */
const CodeEditor = lazy(() => import('../../components/editor/CodeEditor'))
/** Tiptap and KaTeX load with the first Markdown file shown. */
const MarkdownView = lazy(() => import('../../components/editor/MarkdownView'))
/** react-markdown's preview loads with the first Markdown preview tab. */
const MarkdownPreview = lazy(() => import('../../components/editor/MarkdownPreview'))
/** pdf.js and its viewer load with the first PDF shown. */
const PdfViewer = lazy(() => import('../../components/pdf/PdfViewer'))

/** Whether a path is a Markdown file (shown formatted by default). */
const isMarkdown = (path: string) => /\.(md|markdown|mdx)$/i.test(path)

/** Whether a path is a PDF (drawn by pdf.js, changed or not: a binary diff shows nothing). */
const isPdf = (path: string) => /\.pdf$/i.test(path)

/** How a Markdown file is shown. */
type Mode = 'rich' | 'source'

/** What was read: a diff, the text, a PDF's bytes, a picture to show on both sides, or null when the file can't be previewed. */
type Body = { diff: string } | { text: string } | { pdf: Uint8Array } | { picture: true } | null

/** Props: the folder, the file (a `/` path relative to it), and whether this is its Markdown preview tab. */
type Props = { target: GitTarget; path: string; markdownPreview?: boolean }

/** The preview of one file. */
export function FilePreview({ target, path, markdownPreview = false }: Props) {
  const { t } = useTranslation()
  const key = targetKey(target)
  // Whether git sees changes in the file: then its diff is what's worth showing.
  // A Markdown preview draws the file itself, changed or not.
  const changed = useApp((s) => {
    const st = s.git[key]
    return !markdownPreview && !!st && st !== 'loading' && st.files.some((f) => f.path === path)
  })
  const openPreview = useApp((s) => s.openPreview)
  const editor = useEditor()
  const [body, setBody] = useState<Body | undefined>(undefined)
  const [mode, setMode] = useState<Mode>('rich')
  const [contents, setContents] = useState(false)
  const markdown = isMarkdown(path) && !!body && 'text' in body

  useEffect(() => {
    let live = true
    const read: Promise<Body> = isPdf(path)
      ? api.filesReadPdf(target, path).then((bytes) => ({ pdf: new Uint8Array(bytes) }))
      : changed
        ? isPicture(path) && !/\.svg$/i.test(path)
          ? Promise.resolve({ picture: true as const })
          : api
              .reviewDiff(target, path)
              .then((d) => (d.binary ? null : { diff: d.hunks.map(hunkPatch).join('') }))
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
        {markdown && markdownPreview && (
          <IconButton
            label={t('changes.tableOfContents')}
            pressed={contents}
            onClick={() => setContents(!contents)}
          >
            <ListTreeIcon className="size-3.5" />
          </IconButton>
        )}
        {markdown && !markdownPreview && (
          <>
            <IconButton
              label={t('changes.openMarkdownPreview')}
              onClick={() => openPreview(target, path, true)}
            >
              <EyeIcon className="size-3.5" />
            </IconButton>
            <ModeToggle mode={mode} onChange={setMode} />
          </>
        )}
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
      {body && 'pdf' in body ? (
        <div className="min-h-0 flex-1">
          <Suspense fallback={<Loading />}>
            <PdfViewer name={path.split('/').pop() ?? path} bytes={body.pdf} />
          </Suspense>
        </div>
      ) : body && 'text' in body ? (
        // The editor scrolls itself and draws to the panel's edges.
        <div className="min-h-0 flex-1">
          <Suspense fallback={<Loading />}>
            {markdown && markdownPreview ? (
              <SelectionQuote onAdd={(text) => addToChat({ path }, text)}>
                <MarkdownPreview
                  target={target}
                  path={path}
                  value={body.text}
                  contents={contents}
                  onCloseContents={() => setContents(false)}
                />
              </SelectionQuote>
            ) : isMermaidFile(path) ? (
              <MermaidFile content={body.text} />
            ) : markdown && mode === 'rich' ? (
              <SelectionQuote onAdd={(text) => addToChat({ path }, text)}>
                <MarkdownView target={target} path={path} value={body.text} />
              </SelectionQuote>
            ) : (
              <CodeEditor
                path={path}
                value={body.text}
                onAddToChat={(text, from, to) => addToChat({ path, from, to }, text)}
              />
            )}
          </Suspense>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {body === undefined ? (
            <Loading />
          ) : body === null ? (
            <p className="px-1.5 text-[13px] text-muted-foreground">{t('changes.noPreview')}</p>
          ) : 'picture' in body ? (
            <Pictures target={target} path={path} />
          ) : (
            <div className="overflow-hidden rounded-[9px] border border-input bg-code py-1">
              <DiffView path={path} patch={body.diff} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** A header icon button with its name as a tooltip; `pressed` makes it a toggle. */
function IconButton({
  label,
  pressed,
  onClick,
  children
}: {
  label: string
  pressed?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        onClick={onClick}
        className={cn(
          'flex-none rounded p-1 text-muted-foreground transition-colors hover:bg-default hover:text-foreground',
          pressed && 'bg-default text-foreground'
        )}
      >
        {children}
      </button>
    </Tip>
  )
}

/** Orca's Source/Rich Editor toggle: two icon buttons, the shown one pressed. */
function ModeToggle({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  const { t } = useTranslation()
  const items: [Mode, string, typeof CodeIcon][] = [
    ['source', t('changes.source'), CodeIcon],
    ['rich', t('changes.richEditor'), PencilIcon]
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
  return <DelayedLoadingStatus label={t('chat.mention.loading')} className="p-2 px-3.5" />
}
