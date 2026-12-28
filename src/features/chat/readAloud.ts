/**
 * Reads a reply aloud with the computer's own voices (no download, nothing leaves the computer).
 * Code and addresses are skipped. One reply at a time.
 */
import type { Nodes } from 'mdast'
import { useSyncExternalStore } from 'react'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { create } from 'zustand'
import i18n from '../../i18n'

/** The reply being read: its chat's id, `:` and its item's key. */
export const useReading = create<{ key: string | null }>(() => ({ key: null }))

/** The words of a piece of Markdown that are read. */
function words(node: Nodes): string {
  switch (node.type) {
    case 'code':
    case 'html':
    case 'image':
    case 'footnoteReference':
      return ''
    case 'break':
      return ' '
    case 'link': {
      const text = node.children.map(words).join('')
      return /^(https?:|mailto:|www\.)/i.test(text) ? '' : text
    }
  }
  return 'children' in node ? node.children.map(words).join('') : 'value' in node ? node.value : ''
}

/** A reply as sentences to say, in order. */
export function sentences(markdown: string): string[] {
  const parts: string[] = []
  const walk = (node: Nodes) => {
    if (node.type === 'paragraph' || node.type === 'heading') {
      parts.push(words(node))
    } else if (node.type === 'tableRow') {
      parts.push(node.children.map(words).join(', '))
    } else if ('children' in node) {
      node.children.forEach(walk)
    }
  }
  walk(unified().use(remarkParse).use(remarkGfm).parse(markdown))
  const split = new Intl.Segmenter(i18n.language, { granularity: 'sentence' })
  return parts
    .flatMap((p) => [...split.segment(p.replace(/\s+/g, ' '))].map((x) => x.segment.trim()))
    .filter((x) => /[\p{L}\p{N}]/u.test(x))
}

/** The voices, where the system has any; a web view on Linux may not know them at all. */
const speech = () => ('speechSynthesis' in window ? window.speechSynthesis : undefined)

/** The voice to read with: one on this computer, of the app's language if there is one. */
function voice(): SpeechSynthesisVoice | undefined {
  // Those that aren't local send the text to a server.
  const local = (speech()?.getVoices() ?? []).filter((v) => v.localService)
  const own = local.filter((v) => v.lang.slice(0, 2) === i18n.language.slice(0, 2))
  return own.find((v) => v.default) ?? own[0] ?? local.find((v) => v.default) ?? local[0]
}

/** Whether replies can be read here; the voices may be known only after a moment. */
export const useCanRead = (): boolean =>
  useSyncExternalStore(
    (changed) => {
      speech()?.addEventListener?.('voiceschanged', changed)
      return () => speech()?.removeEventListener?.('voiceschanged', changed)
    },
    () => !!voice()
  )

/** What is being said. Kept, as WebKit forgets to tell the end of one nobody holds. */
let saying: SpeechSynthesisUtterance[] = []

/** Stops reading; with `chat`, only a reply of that chat. */
export function stopReading(chat?: string) {
  if (chat && !useReading.getState().key?.startsWith(`${chat}:`)) {
    return
  }
  saying = []
  useReading.setState({ key: null })
  speech()?.cancel()
}

/** Reads a reply aloud, instead of the one being read. */
export function readAloud(key: string, markdown: string) {
  stopReading()
  const by = voice()
  const mine = sentences(markdown).map((text) => {
    const one = new SpeechSynthesisUtterance(text)
    if (by) {
      one.voice = by
      one.lang = by.lang
    }
    return one
  })
  const last = mine.at(-1)
  if (!last) {
    return
  }
  last.onend = last.onerror = () => {
    if (saying === mine) {
      stopReading()
    }
  }
  saying = mine
  useReading.setState({ key })
  mine.forEach((one) => speech()?.speak(one))
}
