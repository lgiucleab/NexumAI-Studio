/**
 * A file's tab: a header with the path, whether it is saved and "Open in {editor}", then its text
 * in a code editor (Monaco, loaded the first time a file opens) or, for a changed file, its diff. A Markdown file opens in
 * the Rich Editor (Tiptap) with Orca's Source/Rich Editor toggle, and "Open
 * Markdown Preview" opens it in a preview tab (react-markdown, with Contents).
 */
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { CodeIcon, EyeIcon, ListTreeIcon, PencilIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group'
import { Tip } from '../../components/ui/tooltip'
import * as api from '../../lib/api'
import { withMonaco } from '../../lib/editor/nls'
import { useEditorPrefs } from '../../lib/editor-prefs'
import { cn } from '../../lib/utils'
import type { GitTarget } from '../../lib/api'
import { targetKey, useApp } from '../../stores/app'
import { DiffView } from '../../components/diff'
import { isMermaidFile, MermaidFile } from '../../components/diagrams'
import { hunkPatch } from '../../components/diff/patch'
import { addToChat } from '../chat/addToChat'
import type { Refusal } from '../../components/editor/markdown/keep'
import { SelectionQuote } from '../chat/SelectionQuote'
import { bufferKey, editBuffer, saveBuffer, unsaved, type FileBuffer } from '../files/buffers'
import { ConflictBar } from '../files/ConflictBar'
import { useReveal } from '../files/open'
import { useFile } from '../files/useFile'
import { Pictures, isPicture } from '../review/Pictures'
import { Segmented } from '../settings/rows'
import { useEditor } from '../sidebar/OpenInEditor'
import { DelayedLoadingStatus } from '../../components/ui/DelayedLoadingStatus'

/** Monaco and its workers are big: they load with the first file shown. */
const CodeEditor = lazy(() => withMonaco(() => import('../../components/editor/CodeEditor')))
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

/** Whether a changed file is a picture, compared as one (an SVG is text). */
const drawn = (path: string) => isPicture(path) && !/\.svg$/i.test(path)

/** How a Markdown file is shown. */
type Mode = 'rich' | 'source'

/** Props: the folder, the file (a `/` path relative to it), and what its tab shows of it. */
type Props = {
  target: GitTarget
  path: string
  /** Its Markdown preview tab. */
  markdownPreview?: boolean
  /** Its changes instead of its text. */
  showChanges?: boolean
}

/** One file. */
export function FilePreview({ target, path, markdownPreview = false, showChanges = false }: Props) {
  const { t } = useTranslation()
  // What git says of the file; a Markdown preview draws the file itself, changed or not.
  const code = useApp((s) => {
    const st = s.git[targetKey(target)]
    return !markdownPreview && !!st && st !== 'loading'
      ? st.files.find((f) => f.path === path)?.code
      : undefined
  })
  const openPreview = useApp((s) => s.openPreview)
  const editor = useEditor()
  const [mode, setMode] = useState<Mode>('rich')
  const [contents, setContents] = useState(false)
  // A line to show is a line of the source.
  const toLine = useReveal((s) => s.at?.key === bufferKey(target, path))
  if (toLine && mode === 'rich') {
    setMode('source')
  }
  // Why the Rich Editor sent this file to Source.
  const [refused, setRefused] = useState<Refusal | null>(null)
  // A deleted file has only its changes; a picture is compared with the one before.
  const changes = !!code && (showChanges || code === 'D' || drawn(path))
  const { key, buffer } = useFile(target, path, !changes && !isPdf(path))
  const markdown = isMarkdown(path) && !changes && !!buffer

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1.5 border-b border-border px-2 py-1.5">
        <span className="min-w-0 truncate font-mono text-[13px]" title={path}>
          {path}
        </span>
        <span className="flex-1">
          {!changes && buffer && !markdownPreview && <SaveState buffer={buffer} />}
        </span>
        {code && code !== 'D' && !drawn(path) && !isPdf(path) && (
          <Segmented
            label={t('editor.view')}
            value={changes ? 'changes' : 'file'}
            options={[
              { value: 'file', label: t('tabs.file') },
              { value: 'changes', label: t('changes.changes') }
            ]}
            onChange={(v) => openPreview(target, path, { changes: v === 'changes' })}
          />
        )}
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
              onClick={() => openPreview(target, path, { markdown: true })}
            >
              <EyeIcon className="size-3.5" />
            </IconButton>
            <ModeToggle
              mode={mode}
              // Asked for again: the text may be fine by now.
              onChange={(m) => {
                setRefused(null)
                setMode(m)
              }}
            />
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
      {!changes && buffer?.conflict && <ConflictBar id={key} buffer={buffer} />}
      {markdown && !markdownPreview && refused && mode === 'source' && (
        <p
          role="status"
          className="border-b border-border px-3 py-1.5 text-[12.5px] text-muted-foreground"
        >
          {t(`rich.refused.${refused.why}`, { line: refused.line })}
        </p>
      )}
      {isPdf(path) ? (
        <PdfFile target={target} path={path} />
      ) : changes ? (
        <FileChanges target={target} path={path} />
      ) : buffer ? (
        // The editor scrolls itself and draws to the panel's edges.
        <div className="min-h-0 flex-1">
          <Suspense fallback={<Loading />}>
            {markdown && markdownPreview ? (
              <SelectionQuote onAdd={(text) => addToChat({ path }, text)}>
                <MarkdownPreview
                  target={target}
                  path={path}
                  value={buffer.text}
                  contents={contents}
                  onCloseContents={() => setContents(false)}
                />
              </SelectionQuote>
            ) : isMermaidFile(path) ? (
              <MermaidFile content={buffer.text} />
            ) : markdown && mode === 'rich' ? (
              <SelectionQuote onAdd={(text) => addToChat({ path }, text)}>
                <MarkdownView
                  target={target}
                  path={path}
                  value={buffer.text}
                  onChange={(text) => editBuffer(key, text)}
                  onSave={() => void saveBuffer(key)}
                  onRefuse={(why) => {
                    setRefused(why)
                    setMode('source')
                  }}
                />
              </SelectionQuote>
            ) : (
              <CodeEditor
                id={key}
                target={target}
                path={path}
                value={buffer.text}
                saved={!unsaved(buffer)}
                onChange={(text) => editBuffer(key, text)}
                onSave={() => void saveBuffer(key)}
                onAddToChat={(text, from, to) => addToChat({ path, from, to }, text)}
              />
            )}
          </Suspense>
        </div>
      ) : (
        <Plain missing={buffer === null} />
      )}
    </div>
  )
}

/** "Saved", "Saving…" or "Not saved", beside the path. */
function SaveState({ buffer }: { buffer: FileBuffer }) {
  const { t } = useTranslation()
  const waits = unsaved(buffer)
  const autosave = useEditorPrefs((s) => s.autosave)
  return (
    <span className={cn('text-[12.5px]', waits ? 'text-warning' : 'text-faint')}>
      {t(
        buffer.saving || (waits && autosave && !buffer.conflict)
          ? 'editor.saving'
          : waits
            ? 'editor.notSaved'
            : 'editor.saved'
      )}
    </span>
  )
}

/** Loading, or that there is no preview. */
function Plain({ missing }: { missing: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="min-h-0 flex-1 p-2">
      {missing ? (
        <p className="px-1.5 text-[13px] text-muted-foreground">{t('changes.noPreview')}</p>
      ) : (
        <Loading />
      )}
    </div>
  )
}

/** A PDF, drawn by pdf.js. */
function PdfFile({ target, path }: { target: GitTarget; path: string }) {
  const bytes = useRead(() => api.filesReadPdf(target, path).then((b) => new Uint8Array(b)), path)
  return bytes ? (
    <div className="min-h-0 flex-1">
      <Suspense fallback={<Loading />}>
        <PdfViewer name={path.split('/').pop() ?? path} bytes={bytes} />
      </Suspense>
    </div>
  ) : (
    <Plain missing={bytes === null} />
  )
}

/** What changed in the file since its last commit; both pictures for a picture. */
function FileChanges({ target, path }: { target: GitTarget; path: string }) {
  // Read again whenever git's state is, so it follows an agent at work.
  const git = useApp((s) => s.git[targetKey(target)])
  const patch = useRead(
    () =>
      drawn(path)
        ? Promise.resolve('')
        : api.reviewDiff(target, path).then((d) => {
            if (d.binary) {
              throw new Error('binary')
            }
            return d.hunks.map(hunkPatch).join('')
          }),
    git
  )
  if (typeof patch !== 'string') {
    return <Plain missing={patch === null} />
  }
  return (
    <div className="min-h-0 flex-1 overflow-auto p-2">
      {drawn(path) ? (
        <Pictures target={target} path={path} version={git} />
      ) : (
        <div className="overflow-hidden rounded-[9px] border border-input bg-code py-1">
          <DiffView path={path} patch={patch} />
        </div>
      )}
    </div>
  )
}

/** Reads something, again when `when` changes; undefined at first, null when it can't be read. */
function useRead<T>(read: () => Promise<T>, when: unknown): T | null | undefined {
  const [got, setGot] = useState<T | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    read().then(
      (v) => live && setGot(() => v),
      () => live && setGot(null)
    )
    return () => {
      live = false
    }
    // `read` is a new function each time; `when` says when it reads something else.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [when])
  return got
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
