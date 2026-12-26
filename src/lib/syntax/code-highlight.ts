/**
 * The one shared code highlighter: @pierre/highlights with VS Code's Light+ and Dark+ themes,
 * as spans whose colours follow the app theme (`.code-hl`). Used by chat code blocks, the Markdown
 * preview (rehype plugin) and the Rich Editor's code blocks.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { codeToTokens, isSupportedLanguage } from '@pierre/highlights/core'
import darkPlus from '@pierre/highlights/themes/dark-plus'
import lightPlus from '@pierre/highlights/themes/light-plus'
import type { Element, ElementContent, Root } from 'hast'
import { withPluginColors } from '../themes/highlighter'
import { ensurePierreHighlightsLoaded, isPierreHighlightsReady } from './pierre-loader'

/** A run of code with its colours (`--hl-light`/`--hl-dark`), or plain when `style` is absent. */
export type MarkdownCodeSpan = {
  text: string
  style?: string
}

const PLAIN_LANGUAGES = new Set(['', 'plain', 'plaintext', 'text', 'txt'])
const CACHE_MAX_ENTRIES = 256
const CACHE_MAX_CODE_LENGTH = 32_768
const MAX_TOKENIZED_LINE_LENGTH = 20_000
// Insertion-ordered, so the first key is the oldest; a hit moves its entry to the end.
const highlightCache = new Map<string, readonly MarkdownCodeSpan[]>()

/** The cached spans for `key`, marked as just used. */
function cacheGet(key: string): readonly MarkdownCodeSpan[] | undefined {
  const spans = highlightCache.get(key)
  if (spans) {
    highlightCache.delete(key)
    highlightCache.set(key, spans)
  }
  return spans
}

/** Caches `spans`, dropping the least recently used entry past the cap. */
function cacheSet(key: string, spans: readonly MarkdownCodeSpan[]): void {
  highlightCache.set(key, spans)
  if (highlightCache.size > CACHE_MAX_ENTRIES) {
    highlightCache.delete(highlightCache.keys().next().value!)
  }
}

const DUAL_THEMES = {
  light: withPluginColors(lightPlus),
  dark: withPluginColors(darkPlus)
} as const

function buildTokenStyle(
  htmlStyle: Record<string, string> | undefined,
  styles: Map<Record<string, string>, string>
): string | undefined {
  if (!htmlStyle) {
    return undefined
  }
  const cached = styles.get(htmlStyle)
  if (cached) {
    return cached
  }
  const light = htmlStyle.color
  const dark = htmlStyle['--hls-dark']
  if (!light && !dark) {
    return undefined
  }
  const parts: string[] = []
  if (light) {
    parts.push(`--hl-light:${light}`)
  }
  if (dark) {
    parts.push(`--hl-dark:${dark}`)
  }
  if (htmlStyle['font-style']) {
    parts.push(`font-style:${htmlStyle['font-style']}`)
  }
  if (htmlStyle['font-weight']) {
    parts.push(`font-weight:${htmlStyle['font-weight']}`)
  }
  const style = parts.join(';')
  styles.set(htmlStyle, style)
  return style
}

function normalizeLanguage(language: string | null | undefined): string | null {
  if (!language) {
    return null
  }
  const trimmed = language.trim().toLowerCase()
  const normalized = trimmed === 'ets' || trimmed === 'arkts' ? 'typescript' : trimmed
  if (
    PLAIN_LANGUAGES.has(normalized) ||
    // Why: ansi tokens drop escape bytes, so spans cannot be sliced from the source.
    normalized === 'ansi' ||
    !isSupportedLanguage(normalized)
  ) {
    return null
  }
  return normalized
}

/** Highlight code synchronously with @pierre/highlights into dual-theme spans matching code's exact UTF-16 length. */
export function highlightCodeSpans(
  language: string | null | undefined,
  code: string
): readonly MarkdownCodeSpan[] | null {
  const lang = normalizeLanguage(language)
  if (!lang || !code) {
    return null
  }
  if (!isPierreHighlightsReady()) {
    void ensurePierreHighlightsLoaded().catch(() => {})
    return null
  }
  const cacheKey = code.length <= CACHE_MAX_CODE_LENGTH ? `${lang}\0${code}` : null
  if (cacheKey) {
    const cached = cacheGet(cacheKey)
    if (cached) {
      return cached
    }
  }

  let spans: MarkdownCodeSpan[]
  try {
    const sanitized = code.replace(/\r(?!\n)/g, ' ')
    const { tokens } = codeToTokens(sanitized, {
      lang,
      themes: DUAL_THEMES,
      tokenizeMaxLineLength: MAX_TOKENIZED_LINE_LENGTH
    })
    // Pierre reuses theme style objects across tokens in a block.
    const styles = new Map<Record<string, string>, string>()
    spans = []
    let cursor = 0
    for (let lineIndex = 0; lineIndex < tokens.length; lineIndex += 1) {
      if (lineIndex > 0) {
        const newline = code.startsWith('\r\n', cursor) ? '\r\n' : '\n'
        spans.push({ text: newline })
        cursor += newline.length
      }
      const lineTokens = tokens[lineIndex]!
      for (const token of lineTokens) {
        const text = code.slice(cursor, cursor + token.content.length)
        cursor += text.length
        const style = buildTokenStyle(token.htmlStyle, styles)
        spans.push(style ? { text, style } : { text })
      }
    }
    if (cursor < code.length) {
      spans.push({ text: code.slice(cursor) })
    }
  } catch {
    return null
  }

  if (cacheKey) {
    cacheSet(cacheKey, spans)
  }
  return spans
}

function extractLanguageFromCodeElement(element: Element): string | null {
  const className: unknown = element.properties?.className
  const classes = Array.isArray(className)
    ? className.map(String)
    : typeof className === 'string'
      ? className.split(/\s+/)
      : []
  for (const token of classes) {
    if (token.startsWith('language-')) {
      return token.slice('language-'.length)
    }
  }
  return null
}

function collectText(nodes: readonly ElementContent[]): string {
  let out = ''
  for (const node of nodes) {
    if (node.type === 'text') {
      out += node.value
    } else if (node.type === 'element') {
      out += collectText(node.children)
    }
  }
  return out
}

function visitPreCode(node: Root | Element): void {
  for (const child of node.children) {
    if (child.type !== 'element') {
      continue
    }
    if (child.tagName === 'pre') {
      const codeEl = child.children.find(
        (entry): entry is Element => entry.type === 'element' && entry.tagName === 'code'
      )
      if (codeEl) {
        const lang = extractLanguageFromCodeElement(codeEl)
        // Why: preview renders mermaid fences as diagrams from the code's raw text children.
        if (lang === 'mermaid') {
          continue
        }
        const text = collectText(codeEl.children)
        const spans = highlightCodeSpans(lang, text)
        if (spans) {
          codeEl.children = spans.map((span): ElementContent =>
            span.style
              ? {
                  type: 'element',
                  tagName: 'span',
                  properties: { className: ['code-hl'], style: span.style },
                  children: [{ type: 'text', value: span.text }]
                }
              : { type: 'text', value: span.text }
          )
        }
      }
      continue
    }
    visitPreCode(child)
  }
}

/** rehype plugin: colours every `<pre><code class="language-x">` in place (mermaid stays raw). */
export function rehypePierreHighlight() {
  return (tree: Root): void => {
    visitPreCode(tree)
  }
}
