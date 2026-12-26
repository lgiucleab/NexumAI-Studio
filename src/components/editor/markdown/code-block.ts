/**
 * The Rich Editor's code block: Tiptap's, with code coloured by the shared highlighter as
 * ProseMirror decorations (redrawn when the WASM loads and as blocks change).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { getChangedRanges, getExtensionField } from '@tiptap/core'
import { CodeBlock, type CodeBlockOptions } from '@tiptap/extension-code-block'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { highlightCodeSpans } from '../../../lib/syntax/code-highlight'
import {
  isPierreHighlightsReady,
  subscribePierreHighlightsReady
} from '../../../lib/syntax/pierre-loader'

type RichMarkdownCodeBlockOptions = CodeBlockOptions & {
  defaultLanguage: string | null | undefined
}

type CodeBlockAt = { node: ProseMirrorNode; pos: number }
type DocumentRange = { from: number; to: number }

function highlightBlock(
  block: CodeBlockAt,
  defaultLanguage: string | null | undefined
): Decoration[] {
  // What a fence says after its language isn't part of it.
  const language =
    (block.node.attrs.language as string | null | undefined)?.split(' ')[0] || defaultLanguage
  // Why: unlabeled fences stay plain, matching preview.
  if (!language) {
    return []
  }
  const spans = highlightCodeSpans(language, block.node.textContent)
  if (!spans) {
    return []
  }
  const decorations: Decoration[] = []
  let from = block.pos + 1

  for (const span of spans) {
    const to = from + span.text.length
    if (span.style) {
      decorations.push(Decoration.inline(from, to, { class: 'code-hl', style: span.style }))
    }
    from = to
  }

  return decorations
}

function findAllCodeBlocks(doc: ProseMirrorNode, name: string): CodeBlockAt[] {
  const blocks: CodeBlockAt[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === name) {
      blocks.push({ node, pos })
      return false
    }
    return true
  })
  return blocks
}

function findCodeBlocksNearRanges(
  doc: ProseMirrorNode,
  name: string,
  ranges: DocumentRange[]
): CodeBlockAt[] {
  const blocks = new Map<number, ProseMirrorNode>()
  const addResolvedBlocks = (position: number): void => {
    // Why: zero-width inserts and deletes have no nodesBetween span.
    const $position = doc.resolve(Math.max(0, Math.min(doc.content.size, position)))
    for (let depth = $position.depth; depth > 0; depth -= 1) {
      const node = $position.node(depth)
      if (node.type.name === name) {
        blocks.set($position.before(depth), node)
      }
    }
  }

  for (const range of ranges) {
    const from = Math.max(0, Math.min(doc.content.size, range.from))
    const to = Math.max(from, Math.min(doc.content.size, range.to))
    addResolvedBlocks(from)
    if (to !== from) {
      addResolvedBlocks(to)
    }
    doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name === name) {
        blocks.set(pos, node)
        return false
      }
      return true
    })
  }

  return Array.from(blocks, ([pos, node]) => ({ pos, node }))
}

function createDecorations(
  doc: ProseMirrorNode,
  name: string,
  defaultLanguage: string | null | undefined
): DecorationSet {
  return DecorationSet.create(
    doc,
    findAllCodeBlocks(doc, name).flatMap((block) => highlightBlock(block, defaultLanguage))
  )
}

function updateDecorations(
  transaction: Transaction,
  decorationSet: DecorationSet,
  name: string,
  defaultLanguage: string | null | undefined,
  pluginKey: PluginKey<DecorationSet>
): DecorationSet {
  if (transaction.getMeta(pluginKey)) {
    return createDecorations(transaction.doc, name, defaultLanguage)
  }
  if (!transaction.docChanged) {
    return decorationSet
  }

  const changedRanges = getChangedRanges(transaction)
  if (changedRanges.length === 0) {
    return createDecorations(transaction.doc, name, defaultLanguage)
  }

  const oldBlocks = findCodeBlocksNearRanges(
    transaction.before,
    name,
    changedRanges.map((range) => range.oldRange)
  )
  const newBlocks = findCodeBlocksNearRanges(
    transaction.doc,
    name,
    changedRanges.map((range) => range.newRange)
  )
  if (oldBlocks.length === 0 && newBlocks.length === 0) {
    return decorationSet.map(transaction.mapping, transaction.doc)
  }

  const mapped = decorationSet.map(transaction.mapping, transaction.doc)
  const staleDecorations = newBlocks.flatMap((block) =>
    mapped.find(block.pos, block.pos + block.node.nodeSize)
  )
  const cleaned = staleDecorations.length > 0 ? mapped.remove(staleDecorations) : mapped

  return cleaned.add(
    transaction.doc,
    newBlocks.flatMap((block) => highlightBlock(block, defaultLanguage))
  )
}

function createRichMarkdownHighlightPlugin({
  name,
  defaultLanguage
}: {
  name: string
  defaultLanguage: string | null | undefined
}): Plugin<DecorationSet> {
  const key = new PluginKey<DecorationSet>('richMarkdownHighlight')
  let initializedWithHighlights = false
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: (_, { doc }) => {
        initializedWithHighlights = isPierreHighlightsReady()
        return createDecorations(doc, name, defaultLanguage)
      },
      apply: (transaction, decorationSet) =>
        updateDecorations(transaction, decorationSet, name, defaultLanguage, key)
    },
    view: (editorView) => {
      const refresh = (): void => {
        if (!editorView.isDestroyed && findAllCodeBlocks(editorView.state.doc, name).length > 0) {
          editorView.dispatch(editorView.state.tr.setMeta(key, true))
        }
      }
      if (!initializedWithHighlights && isPierreHighlightsReady()) {
        queueMicrotask(refresh)
        return {}
      }
      const unsubscribe = subscribePierreHighlightsReady(refresh)
      return { destroy: unsubscribe }
    },
    props: {
      decorations: (state) => key.getState(state)
    }
  })
}

/** Tiptap's code block with Orca's highlighting plugin. */
export const RichMarkdownCodeBlockLowlight = CodeBlock.extend<RichMarkdownCodeBlockOptions>({
  addOptions() {
    return {
      ...CodeBlock.options,
      defaultLanguage: null
    }
  },
  addKeyboardShortcuts() {
    // Why: Tiptap's Mod-Alt-c conflicts with Orca keybindings (editor.copyContext, fileExplorer.copyPath) and AltGr+C.
    const addBaseShortcuts = getExtensionField<
      NonNullable<typeof CodeBlock.config.addKeyboardShortcuts>
    >(CodeBlock, 'addKeyboardShortcuts', this)
    const shortcuts = { ...addBaseShortcuts?.() }
    delete shortcuts['Mod-Alt-c']
    return shortcuts
  },
  addProseMirrorPlugins() {
    // Why: Tiptap copies this method into child configs, so this.parent() would re-enter it and install a second plugin.
    const basePlugins = getExtensionField<
      NonNullable<typeof CodeBlock.config.addProseMirrorPlugins>
    >(CodeBlock, 'addProseMirrorPlugins', this)
    return [
      ...(basePlugins?.() ?? []),
      createRichMarkdownHighlightPlugin({
        name: this.name,
        defaultLanguage: this.options.defaultLanguage
      })
    ]
  }
})
