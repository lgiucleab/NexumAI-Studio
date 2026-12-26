/**
 * "Add to chat" (Phase 4 §6.2.8): puts a selection from a terminal, a file or a preview into the
 * chat's composer as a quote that says where it comes from. Nothing is sent.
 * Quote format ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { toast } from 'sonner'
import i18n from '../../i18n'
import { activeLayout, focusedContent, useApp, type State } from '../../stores/app'
import { allTabs, shownTabs, tabKey, type TabContent } from '../../stores/layout'
import { fillComposer } from './mentions'

/** Where a selection comes from, in words for the agent. */
export type QuoteSource = { path: string; from?: number; to?: number } | 'terminal'

/** The quote: a line with the source, then the lines behind `>`. */
export function quoteFor(source: QuoteSource, text: string): string {
  let head = 'From the terminal:'
  if (source !== 'terminal') {
    const { path, from, to } = source
    const lines = from === undefined ? '' : from === to ? `:${from}` : `:${from}-${to}`
    head = `From \`${path}${lines}\`:`
  }
  // Every kind of line break, so none carries text out of the quote.
  const quoted = text
    .replace(/^(\s*[\r\n])+|\s+$/g, '')
    .split(/\r\n|[\r\n\u2028\u2029]/)
    .map((line) => (line.trim() ? `> ${line.trimEnd()}` : '>'))
  return [head, ...quoted, '', ''].join('\n')
}

/**
 * Puts text and files in the composer of `id` (a session, or a draft's project). When it isn't on
 * screen it starts with them once it is shown, and this returns false. `first`: a message that
 * couldn't be sent, which goes before what was typed since.
 */
export function intoComposer(
  id: string,
  text: string,
  paths: string[] = [],
  first = false
): boolean {
  if (fillComposer(id, text, paths, first)) {
    return true
  }
  /** What is there and what is added, in order. */
  const inOrder = <T>(there: T, added: T): T[] => (first ? [added, there] : [there, added])
  useApp.setState((s) => ({
    prefill: { ...s.prefill, [id]: inOrder(s.prefill[id], text).filter(Boolean).join('\n\n') },
    prefillFiles: paths.length
      ? { ...s.prefillFiles, [id]: inOrder(s.prefillFiles[id] ?? [], paths).flat() }
      : s.prefillFiles
  }))
  return false
}

/** The chat something from elsewhere goes to: the focused one, else one on screen, else an open one. */
export function chatFor(s: State): TabContent | undefined {
  const isChat = (c: TabContent | null): c is TabContent =>
    c?.kind === 'draft' || (c?.kind === 'session' && c.view === 'chat')
  const layout = activeLayout(s)
  return [focusedContent(s), ...shownTabs(layout), ...allTabs(layout)].find(isChat)
}

/** Adds the selection to the chat; says so when there is no chat to add it to. */
export function addToChat(source: QuoteSource, text: string) {
  const chat = text.trim() ? chatFor(useApp.getState()) : undefined
  if (!chat || (chat.kind !== 'draft' && chat.kind !== 'session')) {
    toast.error(i18n.t('chat.quote.noChat'), { id: 'chat.quote.noChat' })
    return
  }
  const id = chat.kind === 'draft' ? chat.projectId : chat.id
  if (!intoComposer(id, quoteFor(source, text))) {
    // Its tab is behind another.
    useApp.getState().activateTab(tabKey(chat))
  }
}
