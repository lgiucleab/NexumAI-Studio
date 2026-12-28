/**
 * A Markdown file's preview tab (Orca's "Open Markdown Preview"): read-only, drawn by
 * react-markdown with Orca's plugins (raw HTML sanitized before math and heading ids) and its
 * markdown-preview.css, with an optional Contents panel of the headings. Project images load
 * through the backend; remote ones show their alt text. Callers load this module lazily.
 */
import 'katex/dist/katex.min.css'
import { ListTreeIcon, XIcon } from 'lucide-react'
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import type { GitTarget } from '../../lib/api'
import { MermaidDiagram } from '../diagrams'
import { VirtualizedList } from '../ui/virtualized-list'
import { PREVIEW_REHYPE_PLUGINS, PREVIEW_REMARK_PLUGINS } from '../../lib/markdown/plugins'
import {
  isPierreHighlightsReady,
  subscribePierreHighlightsReady
} from '../../lib/syntax/pierre-loader'
import { TaskBox } from '../TaskBox'
import { loadProjectImage } from './markdown/images'
import { onLinkClick } from './markdown/links'
import './markdown/markdown-preview.css'
import './markdown/markdown-toc.css'

/** Props: the project, the file, its text, and whether the Contents panel shows. */
type Props = {
  target: GitTarget
  path: string
  value: string
  contents: boolean
  onCloseContents: () => void
}

/** A heading as the Contents panel lists it. */
type Heading = { id: string; text: string; level: number }

/** The preview, with the Contents panel at its left when `contents` is on. */
export default function MarkdownPreview({ target, path, value, contents, onCloseContents }: Props) {
  const body = useRef<HTMLDivElement>(null)
  // Code is drawn plain until the highlighter's WASM loads; then the document is drawn again.
  const highlighted = useSyncExternalStore(subscribePierreHighlightsReady, isPierreHighlightsReady)
  const [headings, setHeadings] = useState<Heading[]>([])
  // Images resolve against this file; `target` is the same project while the tab is open.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const components = useMemo(() => imageComponents(target, path), [path])

  // The headings as drawn, with the ids rehype-slug gave them.
  useLayoutEffect(() => {
    const found = body.current?.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6') ?? []
    setHeadings(
      Array.from(found, (h) => ({
        id: h.id,
        text: h.textContent ?? '',
        level: Number(h.tagName[1])
      }))
    )
  }, [value])

  return (
    <div className="markdown-preview-shell">
      {contents && (
        <Contents
          headings={headings}
          onClose={onCloseContents}
          onNavigate={(id) =>
            body.current?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView()
          }
        />
      )}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the links inside are the focusable elements; this only routes their clicks */}
      <div className="markdown-preview" onClick={onLinkClick}>
        <div ref={body} className="markdown-body">
          <Document value={value} components={components} highlighted={highlighted} />
        </div>
      </div>
    </div>
  )
}

/** Pictures written into the document itself stay; every other address as react-markdown has it. */
const keepPictures = (url: string) => (/^data:image\//i.test(url) ? url : defaultUrlTransform(url))

/** Markdown drawn like the preview, for a notebook's text. */
export function MarkdownBody({ target, path, value }: Pick<Props, 'target' | 'path' | 'value'>) {
  const highlighted = useSyncExternalStore(subscribePierreHighlightsReady, isPierreHighlightsReady)
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- as in the preview above
  const components = useMemo(() => imageComponents(target, path), [path])
  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the links inside are the focusable elements; this only routes their clicks
    <div className="markdown-body" onClick={onLinkClick}>
      <Document value={value} components={components} highlighted={highlighted} />
    </div>
  )
}

/** The document itself, parsed again only when its text changes or code colours become ready. */
const Document = memo(function Document({
  value,
  components
}: {
  value: string
  components: Components
  highlighted: boolean
}) {
  return (
    <ReactMarkdown
      remarkPlugins={PREVIEW_REMARK_PLUGINS}
      rehypePlugins={PREVIEW_REHYPE_PLUGINS}
      components={components}
      urlTransform={keepPictures}
    >
      {value}
    </ReactMarkdown>
  )
})

/** react-markdown's `img` (the file's project images, never a remote fetch) and `pre` (diagrams). */
function imageComponents(target: GitTarget, path: string): Components {
  return {
    // ```mermaid fences reach here unhighlighted (rehypePierreHighlight skips them).
    pre: ({ children, node: _node, ...rest }) => {
      const code = (children as { props?: { className?: string; children?: unknown } })?.props
      const fallback = <pre {...rest}>{children}</pre>
      return code?.className === 'language-mermaid' ? (
        <MermaidDiagram
          content={String(code.children ?? '').replace(/\n$/, '')}
          expandable
          fallback={fallback}
        />
      ) : (
        fallback
      )
    },
    input: TaskBox,
    img: ({ src, alt, title }) => (
      <ProjectImage target={target} path={path} src={String(src ?? '')} alt={alt} title={title} />
    )
  }
}

/** The alt text until the image's bytes arrive, then the image (its Blob URL revoked on unmount). */
function ProjectImage({
  target,
  path,
  src,
  alt,
  title
}: {
  target: GitTarget
  path: string
  src: string
  alt?: string
  title?: string
}) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    let loaded: string | null = null
    void loadProjectImage(target, path, src).then((u) => {
      loaded = u
      if (live) {
        setUrl(u)
      } else if (u?.startsWith('blob:')) {
        URL.revokeObjectURL(u)
      }
    })
    return () => {
      live = false
      if (loaded?.startsWith('blob:')) {
        URL.revokeObjectURL(loaded)
      }
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [path, src])
  return url ? (
    <img src={url} alt={alt} title={title} />
  ) : (
    <span className="markdown-image">{alt}</span>
  )
}

/** A heading's row key in the Contents panel. */
const headingKey = (h: Heading) => h.id

/** Orca's Contents panel: the headings, indented by level; a click scrolls to one. */
function Contents({
  headings,
  onClose,
  onNavigate
}: {
  headings: Heading[]
  onClose: () => void
  onNavigate: (id: string) => void
}) {
  const { t } = useTranslation()
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const top = Math.min(...headings.map((h) => h.level))
  return (
    <nav className="markdown-toc-panel" aria-label={t('changes.tableOfContents')}>
      <div className="markdown-toc-header">
        <ListTreeIcon className="size-3.5" />
        <span>{t('changes.contents')}</span>
        <button
          type="button"
          aria-label={t('common.close')}
          onClick={onClose}
          className="ml-auto grid size-6 flex-none place-items-center rounded hover:bg-default hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div ref={setScroller} className="markdown-toc-list">
        {headings.length === 0 ? (
          <p className="markdown-toc-empty">{t('changes.noHeadings')}</p>
        ) : (
          // Orca's VirtualMarkdownTableOfContents: 28 px rows, windowed past 50.
          <VirtualizedList
            rows={headings}
            getRowKey={headingKey}
            scrollElement={scroller}
            estimateRowHeightPx={28}
            renderRow={(h) => (
              <div
                key={h.id}
                className="markdown-toc-row"
                style={{ paddingLeft: 4 + (h.level - top) * 14 }}
              >
                <button
                  type="button"
                  className="markdown-toc-title-button"
                  onClick={() => onNavigate(h.id)}
                >
                  <span className="markdown-toc-title">{h.text}</span>
                </button>
              </div>
            )}
          />
        )}
      </div>
    </nav>
  )
}
