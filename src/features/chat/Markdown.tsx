/**
 * The CLI's reply as Markdown (GitHub flavor, safe HTML, math) through Orca's plugins.
 * Fenced code uses CodeBlock;
 * links show their address on hover but do not open (no opener plugin yet).
 */
import 'katex/dist/katex.min.css'
import { memo, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import { MermaidDiagram } from '../../components/diagrams'
import { Tip } from '../../components/ui/tooltip'
import { CHAT_REMARK_PLUGINS, chatRehypePlugins } from '../../lib/markdown/plugins'
import { highlightCodeSpans } from '../../lib/syntax/code-highlight'
import {
  isPierreHighlightsReady,
  subscribePierreHighlightsReady
} from '../../lib/syntax/pierre-loader'
import { parseChart } from './chart'
import { ChartBlock } from './ChartBlock'
import { CodeBlock } from './CodeBlock'
import { rehypeWords } from './smoothText'

/** Fenced code coloured by the shared highlighter; plain until its WASM has loaded. */
function HighlightedCode({ language, text }: { language: string; text: string }) {
  // Subscribing redraws the block when the highlighter becomes ready.
  useSyncExternalStore(subscribePierreHighlightsReady, isPierreHighlightsReady)
  const spans = highlightCodeSpans(language, text)
  if (!spans) {
    return text
  }
  return spans.map((span, i) =>
    span.style ? (
      <span key={i} className="code-hl" style={styleOf(span.style)}>
        {span.text}
      </span>
    ) : (
      span.text
    )
  )
}

/** A span's `--hl-light:…;--hl-dark:…;font-style:…` string as a React style object. */
function styleOf(css: string): CSSProperties {
  return Object.fromEntries(
    css.split(';').map((part) => {
      const at = part.indexOf(':')
      const name = part.slice(0, at)
      // Custom properties keep their name; others become camelCase (font-style → fontStyle).
      const key = name.startsWith('--')
        ? name
        : name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())
      return [key, part.slice(at + 1)]
    })
  )
}

/** Element overrides: Nexum's code blocks, inert links, compact spacing. */
/** A fenced code block, coloured, with its language label and Copy. */
function CodePre({ children }: { children?: ReactNode }) {
  // react-markdown wraps fenced code as <pre><code class="language-x">.
  const code = (children as { props?: { className?: string; children?: unknown } })?.props
  const text = String(code?.children ?? '').replace(/\n$/, '')
  const language = code?.className?.replace('language-', '') ?? ''
  return (
    <CodeBlock label={language} copyText={text}>
      <HighlightedCode language={language} text={text} />
    </CodeBlock>
  )
}

const components: Components = {
  pre: CodePre,
  code({ children }) {
    return (
      <code className="rounded-[5px] bg-code px-1 py-px font-mono text-(length:--chat-code-font-size)">
        {children}
      </code>
    )
  },
  a({ href, children }) {
    return (
      <Tip label={href}>
        <span className="text-link underline decoration-link/40">{children}</span>
      </Tip>
    )
  },
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
  h1: ({ children }) => <h1 className="mt-1 text-[1.19em] font-semibold">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-1 text-[1.09em] font-semibold">{children}</h2>,
  h3: ({ children }) => <h3 className="font-semibold">{children}</h3>,
  table: ({ children }) => (
    <table className="border-collapse text-[0.875em] [&_td]:border [&_td]:border-input [&_td]:px-2 [&_th]:border [&_th]:border-input [&_th]:px-2">
      {children}
    </table>
  )
}

/** A finished reply also draws ```mermaid and ```chart blocks; while it streams they stay code. */
const doneComponents: Components = {
  ...components,
  pre({ children }) {
    const code = (children as { props?: { className?: string; children?: unknown } })?.props
    const text = String(code?.children ?? '').replace(/\n$/, '')
    const chart = code?.className === 'language-chart' ? parseChart(text) : null
    if (chart) {
      return <ChartBlock chart={chart} />
    }
    if (code?.className !== 'language-mermaid') {
      return <CodePre>{children}</CodePre>
    }
    return <MermaidDiagram content={text} expandable fallback={<CodePre>{children}</CodePre>} />
  }
}

const REHYPE = chatRehypePlugins()
const LIVE_REHYPE = chatRehypePlugins([rehypeWords])

/**
 * Renders `text` as Markdown. Memoized on the text: while a reply streams,
 * only the reply that changed is parsed again, not every earlier one.
 * `live`: each word fades in as it first appears.
 */
export const Markdown = memo(function Markdown({ text, live }: { text: string; live?: boolean }) {
  return (
    // Reading size: 16px with 1.65 line height and 12px between blocks.
    <div className="flex flex-col gap-3 text-(length:--chat-font-size) leading-(--chat-line-height) font-(family-name:--chat-font-family) text-chat-foreground select-text">
      <ReactMarkdown
        remarkPlugins={CHAT_REMARK_PLUGINS}
        rehypePlugins={live ? LIVE_REHYPE : REHYPE}
        components={live ? components : doneComponents}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
