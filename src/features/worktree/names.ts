/**
 * What a new worktree's branch is called (Phase 4 §6.1.10, Orca's rules): a slug of the chat's
 * name with accents folded and emoji spelled out, or a random sea creature when nothing is left.
 * Also the `:shortcode:` emoji of the Name field.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import creatures from './creatures.json'

/** An emoji and one of its names. */
export type EmojiName = { emoji: string; code: string }

/** The longest slug. */
const MAX_SLUG = 48
/** The most emoji suggested at once. */
const MAX_SUGGESTIONS = 8

/** Letters Unicode does not split into an ASCII letter and a mark. */
const WHOLE_LETTERS: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  ð: 'd',
  đ: 'd',
  ħ: 'h',
  ı: 'i',
  ł: 'l',
  ø: 'o',
  œ: 'oe',
  þ: 'th'
}

/** Emoji → its names, separated by spaces; null until loaded (60 KB, so only when needed). */
let names: Record<string, string> | null = null

/** Loads the emoji names. */
export async function loadEmoji(): Promise<void> {
  names ??= (await import('./emojiShortcodes.json')).default
}

/** Whether `text` has an emoji, so its slug needs `loadEmoji`. */
export const hasEmoji = (text: string) =>
  /[\p{Emoji_Presentation}\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(text)

/** An emoji without its variation selector and skin tone. */
const plain = (emoji: string) => emoji.replace(/\ufe0f|[\u{1f3fb}-\u{1f3ff}]/gu, '')

/** Spells emoji out: "🚀 go" → " rocket  go". Prefers a word over `+1`, `no` or `flag_xx`. */
function spellEmoji(text: string): string {
  if (!names || !hasEmoji(text)) {
    return text
  }
  const byPlain = new Map(Object.entries(names).map(([emoji, codes]) => [plain(emoji), codes]))
  return Array.from(new Intl.Segmenter('en').segment(text), ({ segment }) => {
    const codes = byPlain.get(plain(segment))?.split(' ')
    if (!codes) {
      return segment
    }
    const words = codes.filter((c) => /^[a-z].{2}/.test(c))
    return ` ${words.find((c) => !c.startsWith('flag_')) ?? words[0] ?? codes[0]} `
  }).join('')
}

/** `text` as a branch segment: ASCII letters, digits, dots and dashes; may be empty. */
export function slug(text: string): string {
  return (
    spellEmoji(text)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .replace(/[ßæðđħıłøœþ]/g, (c) => WHOLE_LETTERS[c])
      // "user's" is one word.
      .replace(/([a-z0-9])['’](?=[a-z0-9])/g, '$1')
      .replace(/[^a-z0-9.]+/g, '-')
      // Git refuses repeated dots and a `.lock` ending.
      .replace(/\.{2,}/g, '.')
      .replace(/\.lock$/, '-lock')
      .slice(0, MAX_SLUG)
      .replace(/^[.-]+|[.-]+$/g, '')
  )
}

/** The draw (0..1) for the next creature: kept until used, so the draft shows the name it will get. */
let drawn = Math.random()

/** Draws the next creature, once the last one was used. */
export function drawCreature(random = Math.random()): void {
  drawn = random
}

/** The branch a worktree chat named `title` gets, unless the user types one. */
export function suggestedBranch(title: string): string {
  return `nexum/${slug(title) || creatures[Math.floor(drawn * creatures.length)]}`
}

/** Emoji whose name contains `query`: exact, then at the start, then anywhere. */
export function searchEmoji(query: string): EmojiName[] {
  const q = query.toLowerCase()
  const rank = (code: string) => (code === q ? 0 : code.startsWith(q) ? 1 : 2)
  return Object.entries(names ?? {})
    .flatMap(([emoji, codes]) => {
      const code = codes
        .split(' ')
        .filter((c) => c.includes(q))
        .toSorted((a, b) => rank(a) - rank(b))[0]
      return code ? [{ emoji, code }] : []
    })
    .toSorted((a, b) => rank(a.code) - rank(b.code) || a.code.length - b.code.length)
    .slice(0, MAX_SUGGESTIONS)
}

/** The unfinished `:shortcode` that ends at the cursor, without its colon; null when there is none. */
export function openShortcode(value: string, cursor: number): string | null {
  // After a letter or digit a colon is punctuation ("10:30").
  return /(?:^|[^\p{L}\p{N}:]):([\w+-]*)$/u.exec(value.slice(0, cursor))?.[1] ?? null
}

/** Replaces the shortcode ending at the cursor with `emoji`. */
export function insertEmoji(value: string, cursor: number, code: string, emoji: string) {
  const start = cursor - code.length - 1
  return {
    value: value.slice(0, start) + emoji + value.slice(cursor),
    cursor: start + emoji.length
  }
}

/** Turns a `:rocket:` just closed at the cursor into its emoji; null when it names none. */
export function completeEmoji(value: string, cursor: number) {
  const before = value.slice(0, cursor)
  const code = before.endsWith(':') ? openShortcode(value, cursor - 1) : null
  const found = code && Object.entries(names ?? {}).find(([, c]) => c.split(' ').includes(code))
  return found ? insertEmoji(value, cursor, `${code}:`, found[0]) : null
}
