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

/** The composer a quote goes to: the focused chat, else one on screen, else an open one. */
function chatFor(s: State): TabContent | undefined {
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
  const quote = quoteFor(source, text)
  if (!fillComposer(id, quote)) {
    // Its tab is behind another: the composer starts with the quote when it is opened.
    useApp.setState((s) => ({
      prefill: { ...s.prefill, [id]: `${s.prefill[id] ? `${s.prefill[id]}\n\n` : ''}${quote}` }
    }))
    useApp.getState().activateTab(tabKey(chat))
  }
}
