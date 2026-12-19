/**
 * Orca's react-markdown plugin lists, for chat replies and for the Markdown preview tab.
 * Raw HTML is parsed, then sanitized with Orca's schemas before math is drawn, so agent text
 * or a file can never inject script, event handlers or `javascript:` links.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize'
import rehypeSlug from 'rehype-slug'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import type { PluggableList } from 'unified'
import { rehypePierreHighlight } from '../syntax/code-highlight'
import { remarkChatMath, remarkSingleDollarMath } from './chat-math'
import { MARKDOWN_MATH_KATEX_SETTINGS } from './math-rules'

const attributes = defaultSchema.attributes ?? {}
const MATH_CLASSES = ['className', 'language-math', 'math-inline', 'math-display'] as const

/** Orca's comment schema: GitHub's, plus details, kbd, sub, sup, ins and math classes. */
export const chatSanitizeSchema: SanitizeSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'details', 'summary', 'sub', 'sup', 'ins', 'kbd'],
  attributes: {
    ...attributes,
    a: [...(attributes.a ?? []), 'href', 'title'],
    details: [...(attributes.details ?? []), 'open'],
    img: [...(attributes.img ?? []), 'src', 'alt', 'title', 'width', 'height'],
    input: [...(attributes.input ?? []), 'type', 'checked', 'disabled'],
    code: [...(attributes.code ?? []), [...MATH_CLASSES]],
    span: [...(attributes.span ?? []), [...MATH_CLASSES, 'whitespace-pre-wrap']],
    div: [...(attributes.div ?? []), [...MATH_CLASSES, 'whitespace-pre-wrap']],
    td: [...(attributes.td ?? []), 'align'],
    th: [...(attributes.th ?? []), 'align']
  },
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src ?? []), 'data', 'blob']
  }
}

/** Authored ids get this prefix from the sanitizer; heading slugs (added after) do not. */
export const PREVIEW_ID_PREFIX = 'user-content-'

/** Orca's preview schema: the comment one, plus ids, alignment and code-language classes. */
const previewSanitizeSchema: SanitizeSchema = {
  ...chatSanitizeSchema,
  clobberPrefix: PREVIEW_ID_PREFIX,
  attributes: {
    ...chatSanitizeSchema.attributes,
    '*': [...(attributes['*'] ?? []), 'id'],
    code: [
      ...(attributes.code ?? []),
      ['className', /^language-[\w-]+$/, 'math-inline', 'math-display']
    ],
    div: [...(attributes.div ?? []), ['className', /^language-[\w-]+$/], 'align'],
    pre: [...(attributes.pre ?? []), ['className', /^language-[\w-]+$/]]
  }
}

/** Chat: GFM with `~~double~~` strikes only (agents write ranges like 1~2), and chat math. */
export const CHAT_REMARK_PLUGINS: PluggableList = [
  [remarkGfm, { singleTilde: false }],
  remarkChatMath
]

/** Chat: raw HTML, sanitized, then `extra` (word fade-in), then KaTeX. */
export function chatRehypePlugins(extra: PluggableList = []): PluggableList {
  return [
    rehypeRaw,
    [rehypeSanitize, chatSanitizeSchema],
    ...extra,
    [rehypeKatex, MARKDOWN_MATH_KATEX_SETTINGS]
  ]
}

/** Preview: GFM, hidden front matter, `$$` math and chat's single-dollar rule. */
export const PREVIEW_REMARK_PLUGINS: PluggableList = [
  remarkGfm,
  [remarkFrontmatter, ['yaml', 'toml']],
  [remarkMath, { singleDollarTextMath: false }],
  remarkSingleDollarMath
]

/** Preview: raw HTML, sanitized before heading ids, code colours and math are added. */
export const PREVIEW_REHYPE_PLUGINS: PluggableList = [
  rehypeRaw,
  [rehypeSanitize, previewSanitizeSchema],
  rehypeSlug,
  rehypePierreHighlight,
  [rehypeKatex, MARKDOWN_MATH_KATEX_SETTINGS]
]
