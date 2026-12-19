// Tests for the chat's appearance (Orca's Chat UI settings): ranges, defaults, the CSS it sets and
// the chat text-size steps.
import { beforeEach, expect, test } from 'vitest'
import {
  applyChatAppearance,
  chatAppearance,
  chatVars,
  contrastMix,
  normalize,
  resetChatAppearance,
  setChatAppearance,
  stepChatFontSize
} from './chat-appearance'

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('style')
})

test("Orca's defaults and ranges", () => {
  expect(chatAppearance()).toEqual({
    fontFamily: '',
    fontSize: 13,
    codeFontSize: 12,
    lineHeight: 1.5,
    width: 'comfortable',
    contrast: 100,
    matchTerminal: false
  })
  expect(
    normalize({ fontSize: 40, codeFontSize: 2, lineHeight: 9, contrast: 10, width: 'huge' })
  ).toMatchObject({
    fontSize: 28,
    codeFontSize: 10,
    lineHeight: 2.2,
    contrast: 50,
    width: 'comfortable'
  })
  expect(normalize('junk').fontSize).toBe(13)
})

test('contrast mixes body text as Orca: 88% at 100, toward 56% (dark) or 64% (light) and 100%', () => {
  expect([
    contrastMix(100, false),
    contrastMix(50, false),
    contrastMix(50, true),
    contrastMix(150, false)
  ]).toEqual([88, 56, 64, 100])
})

test('the CSS: sizes, line height in px, width, font and contrast', () => {
  expect(chatVars(chatAppearance(), false)).toEqual({
    '--chat-font-size': '13px',
    '--chat-code-font-size': '12px',
    '--chat-line-height': '20px',
    '--chat-content-max-width': '46rem',
    '--chat-font-family': 'var(--font-sans)',
    '--chat-foreground-mix': '88%'
  })
  const wide = chatVars(
    normalize({ width: 'full', fontFamily: 'Inter', fontSize: 16, lineHeight: 1.8 }),
    false
  )
  expect(wide['--chat-content-max-width']).toBe('100%')
  expect(wide['--chat-font-family']).toBe('"Inter", var(--font-sans)')
  expect(wide['--chat-line-height']).toBe('29px')
  expect(chatVars(normalize({ width: 'wide' }), false)['--chat-content-max-width']).toBe('60rem')
})

test('matching the terminal takes its font and size, at full contrast', () => {
  expect(
    chatVars(normalize({ matchTerminal: true, fontSize: 20, contrast: 60 }), false)
  ).toMatchObject({
    '--chat-font-size': '13px',
    '--chat-code-font-size': '13px',
    '--chat-font-family': 'var(--font-mono)',
    '--chat-foreground-mix': '100%'
  })
})

test('a change is saved on this device and applied to the page; Reset restores the defaults', () => {
  setChatAppearance({ fontSize: 15 })
  expect(JSON.parse(localStorage.getItem('nexum.chatAppearance')!)).toMatchObject({ fontSize: 15 })
  expect(document.documentElement.style.getPropertyValue('--chat-font-size')).toBe('15px')
  resetChatAppearance()
  expect(chatAppearance().fontSize).toBe(13)
  applyChatAppearance()
  expect(document.documentElement.style.getPropertyValue('--chat-font-size')).toBe('13px')
})

test('the chat text-size keys step by 1 px within 12–28 and reset to 13', () => {
  stepChatFontSize('in')
  expect(chatAppearance().fontSize).toBe(14)
  stepChatFontSize('reset')
  stepChatFontSize('out')
  stepChatFontSize('out')
  expect(chatAppearance().fontSize).toBe(12)
})
