/** What the search of Settings finds on the Appearance page. */
import type { SettingEntry } from './entries'

export const APPEARANCE_ENTRIES: SettingEntry[] = [
  {
    id: 'theme',
    title: 'settings.theme',
    keywords: ['theme', 'dark mode', 'light mode', 'colors']
  },
  {
    id: 'appColors',
    title: 'settings.themes.title',
    description: 'settings.themes.description',
    keywords: ['theme', 'plugin', 'palette', 'syntax', 'orca']
  },
  { id: 'appContrast', title: 'settings.chat.contrast', description: 'settings.themes.contrast' },
  {
    id: 'myTheme',
    title: 'settings.themes.mine',
    description: 'settings.themes.mineHint',
    keywords: ['vs code', 'custom', 'color']
  },
  { id: 'zoom', title: 'settings.uiZoom.title', keywords: ['scale', 'size'] },
  { id: 'textSize', title: 'settings.chat.size', keywords: ['font size'] },
  {
    id: 'matchTerminal',
    title: 'settings.chat.matchTerminal',
    description: 'settings.chat.matchTerminalDescription'
  },
  {
    id: 'contrast',
    title: 'settings.chat.contrast',
    description: 'settings.chat.contrastDescription'
  },
  {
    id: 'fontFamily',
    title: 'settings.chat.fontFamily',
    description: 'settings.chat.fontFamilyDescription',
    keywords: ['typeface']
  },
  {
    id: 'codeTextSize',
    title: 'settings.chat.codeTextSize',
    description: 'settings.chat.codeTextSizeDescription'
  },
  {
    id: 'lineHeight',
    title: 'settings.chat.lineHeight',
    description: 'settings.chat.lineHeightDescription'
  },
  { id: 'width', title: 'settings.chat.width', description: 'settings.chat.widthDescription' },
  {
    id: 'reset',
    title: 'settings.chat.resetTitle',
    description: 'settings.chat.resetDescription'
  },
  {
    id: 'terminalColors',
    title: 'settings.terminal.colorsTitle',
    description: 'settings.terminal.colorsDescription',
    keywords: ['theme', 'palette', 'ansi', 'ghostty', 'warp', 'import']
  },
  {
    id: 'appIcon',
    title: 'settings.appIcon.title',
    description: 'settings.appIcon.description',
    keywords: ['dock', 'taskbar', 'logo']
  },
  {
    id: 'statusBar',
    title: 'statusBar.settings.title',
    description: 'statusBar.settings.description'
  },
  { id: 'pet', title: 'settings.pet.title', description: 'settings.pet.description' }
]
