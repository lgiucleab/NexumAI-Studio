/**
 * What a notebook's cells put out: text with its terminal colors, pictures, tables and other HTML,
 * and Markdown. HTML is cleaned first: no scripts, forms, styles for the page or outside pictures.
 */
import DOMPurify from 'dompurify'
import { memo, useMemo } from 'react'
import type { GitTarget } from '../../../lib/api'
import { ANSI, useTerminalTheme } from '../../../lib/terminal/colors'
import { cn } from '../../../lib/cn'
import { onLinkClick } from '../markdown/links'
import { MarkdownBody } from '../MarkdownPreview'
import type { Output } from './notebook'
import { pieces, waysToShow, type Shown } from './outputs'
import './notebook.css'

/** Where the notebook is: its Markdown may show the project's pictures. */
type Place = { target: GitTarget; path: string }

/** A cell's outputs, in order. */
export function Outputs({ outputs, ...place }: Place & { outputs: Output[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 pt-1.5">
      {outputs.map((output, i) => (
        <One key={i} output={output} {...place} />
      ))}
    </div>
  )
}

/** HTML that is safe to draw in the app's own page; '' when nothing of it can be seen. */
function clean(html: string): string {
  const page = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'video', 'audio'],
    // Names and classes would reach the app's own styles and code.
    FORBID_ATTR: ['id', 'class', 'name', 'tabindex'],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true
  }) as DocumentFragment
  const seen = page.textContent?.trim() || page.querySelector('img, svg')
  const box = document.createElement('div')
  box.append(page)
  return seen ? box.innerHTML : ''
}

/** One output, in the best way that shows something (a chart that needs scripts has only text). */
const One = memo(function One({ output, target, path }: Place & { output: Output }) {
  const shown = useMemo(() => {
    for (const way of waysToShow(output)) {
      const best = way.as === 'html' ? { ...way, text: clean(way.text) } : way
      if (best.as === 'image' || best.text) {
        return best
      }
    }
    return null
  }, [output])
  return shown && <Drawn shown={shown} target={target} path={path} />
})

/** An output drawn. */
function Drawn({ shown, target, path }: Place & { shown: Shown }) {
  switch (shown.as) {
    case 'image':
      // What it shows is in the code above it; there is no better name to read out.
      return <img src={shown.src} alt="" className="max-h-[520px] max-w-full self-start" />
    case 'html':
      return (
        // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the links inside are the focusable elements; this only routes their clicks
        <div
          className="notebook-html select-text"
          onClick={onLinkClick}
          dangerouslySetInnerHTML={{ __html: shown.text }}
        />
      )
    case 'markdown':
      return <MarkdownBody target={target} path={path} value={shown.text} />
    default:
      return <Text text={shown.text} error={shown.error} />
  }
}

/** Text, in the terminal's colors. */
function Text({ text, error }: { text: string; error: boolean }) {
  const theme = useTerminalTheme()
  const parts = useMemo(() => pieces(text.replace(/\n$/, '')), [text])
  return (
    <pre
      className={cn(
        'max-h-[420px] overflow-auto rounded-md py-1 font-mono text-[12px] leading-[18px] break-words whitespace-pre-wrap select-text',
        error && 'bg-destructive/10 px-2'
      )}
    >
      {parts.map((p, i) => (
        <span
          key={i}
          style={{
            color: typeof p.color === 'number' ? theme[ANSI[p.color]] : p.color,
            fontWeight: p.bold ? 600 : undefined
          }}
        >
          {p.text}
        </span>
      ))}
    </pre>
  )
}
