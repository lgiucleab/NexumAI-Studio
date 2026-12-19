/**
 * Guards the layout shell's tokens (spec step 4.1): Orca's header row, tab
 * strip, pill, pane header, divider, shell frame and card values and radius
 * scale, and no bar left at the old 46 px header height.
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

/** Vitest blanks CSS imports, so the files are read directly (tests run from the repo root). */
const css = readFileSync('src/index.css', 'utf8')

/** Collapses whitespace so a value wrapped over lines still matches. */
const flat = (s: string) => s.replace(/\s+/g, ' ')

test('the shell uses Orca’s layout tokens', () => {
  for (const decl of [
    '--app-header-height: 36px;',
    '--split-tab-strip-height: 36px;',
    '--tab-strip-inset: 6px;',
    '--workspace-tab-row-height: 32px;',
    '--pill-height: 26px;',
    '--pane-card-header-height: 24px;',
    '--divider-grab-reach: 7px;',
    '--divider-hover-delay: 200ms;',
    '--shell-card-radius: var(--radius-md);',
    '--shell-card-inset: 6px;',
    '--radius: 0.625rem;'
  ]) {
    expect(flat(css)).toContain(decl)
  }
  expect(flat(css)).toMatch(/--shell-frame: var\(--[a-z-]+\);/)
})

test('radii follow Orca’s scale', () => {
  for (const decl of [
    '--radius-sm: calc(var(--radius) * 0.6);',
    '--radius-md: calc(var(--radius) * 0.8);',
    '--radius-lg: var(--radius);',
    '--radius-xl: calc(var(--radius) * 1.4);'
  ]) {
    expect(flat(css)).toContain(decl)
  }
})

test('Tailwind names the shell tokens', () => {
  for (const decl of [
    '--color-shell-frame: var(--shell-frame);',
    '--spacing-app-header: var(--app-header-height);',
    '--spacing-pill: var(--pill-height);',
    '--spacing-pane-card-header: var(--pane-card-header-height);',
    '--spacing-tab-strip-inset: var(--tab-strip-inset);'
  ]) {
    expect(flat(css)).toContain(decl)
  }
})

test('no header bar keeps the old 46 px height', () => {
  for (const file of [
    'src/features/sidebar/Sidebar.tsx',
    'src/features/chat/ChatHeader.tsx',
    'src/features/shell/WindowButtons.tsx',
    'src/features/shell/WindowControls.tsx',
    'src/features/changes/RightPanel.tsx',
    'src/features/panes/PaneGrid.tsx'
  ]) {
    expect(readFileSync(file, 'utf8'), file).not.toMatch(/h-\[46px\]/)
  }
})
