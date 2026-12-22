/**
 * Finds the parts of a JSON text by their place in it, so an edit can change one of them and leave
 * the rest exactly as it was written (numbers, key order, spaces). For text `JSON.parse` accepts.
 */

/** Where a value begins and ends in the text. */
export type Span = [start: number, end: number]

/** The first character from `i` on that isn't white space. */
function skip(text: string, i: number): number {
  while (text.charCodeAt(i) <= 32) {
    i++
  }
  return i
}

/** The end of the string that starts at `i`. */
function stringEnd(text: string, i: number): number {
  for (i++; text[i] !== '"'; i++) {
    if (text[i] === '\\') {
      i++
    }
  }
  return i + 1
}

/** The end of the value that starts at `i`. */
function valueEnd(text: string, i: number): number {
  if (text[i] === '"') {
    return stringEnd(text, i)
  }
  if (text[i] !== '{' && text[i] !== '[') {
    while (i < text.length && !/[\s,\]}]/.test(text[i])) {
      i++
    }
    return i
  }
  let depth = 0
  do {
    const c = text[i]
    if (c === '"') {
      i = stringEnd(text, i)
      continue
    }
    depth += c === '{' || c === '[' ? 1 : c === '}' || c === ']' ? -1 : 0
    i++
  } while (depth > 0)
  return i
}

/** The items of the array that starts at `start`. */
export function items(text: string, start: number): Span[] {
  const found: Span[] = []
  let i = skip(text, start + 1)
  while (text[i] !== ']') {
    const end = valueEnd(text, i)
    found.push([i, end])
    i = skip(text, end)
    i = text[i] === ',' ? skip(text, i + 1) : i
  }
  return found
}

/** The values of the object that starts at `start`, by their key; the last of a repeated key. */
export function members(text: string, start: number): Map<string, Span> {
  const found = new Map<string, Span>()
  let i = skip(text, start + 1)
  while (text[i] !== '}') {
    const end = stringEnd(text, i)
    const key = JSON.parse(text.slice(i, end)) as string
    // Past the colon.
    const value = skip(text, skip(text, end) + 1)
    const last = valueEnd(text, value)
    found.set(key, [value, last])
    i = skip(text, last)
    i = text[i] === ',' ? skip(text, i + 1) : i
  }
  return found
}

/** Where the text's own object starts: after a byte order mark or spaces. */
export const rootOf = (text: string) => text.indexOf('{')
