/**
 * The letter a key press means across keyboard layouts, so letter shortcuts work on
 * Cyrillic, Greek and other non-Latin layouts.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/**
 * The lowercase letter a key press means. A Latin-script letter (QWERTY, AZERTY, Dvorak, accented
 * letters) is taken as typed; only a letter from another script falls back to the physical key.
 * Dead keys and other non-letters return "".
 */
export function layoutLetterFromKeyEvent(event: { code?: string; key: string }): string {
  const typed = event.key
  if ([...typed].length !== 1 || !/\p{L}/u.test(typed)) {
    return ''
  }
  if (/\p{Script=Latin}/u.test(typed)) {
    return typed.toLowerCase()
  }
  const code = event.code ?? ''
  return code.startsWith('Key') && code.length === 4 ? code.slice(3).toLowerCase() : ''
}
