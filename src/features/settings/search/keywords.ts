/** Words that find a whole settings section: English, matched in every language, never shown. */
import type { SearchableSection } from './entries'

/** Extra words for a whole section. */
export const SECTION_KEYWORDS: Partial<Record<SearchableSection, string[]>> = {
  accounts: ['sign in', 'login', 'claude', 'codex', 'gemini', 'opencode', 'cli'],
  agents: [
    'install',
    'update',
    'cli',
    'copilot',
    'cursor',
    'grok',
    'goose',
    'qwen',
    'kimi',
    'kiro'
  ],
  sync: ['devices', 'encryption', 'recovery key', 'backup'],
  about: ['version', 'licenses'],
  shortcuts: ['keybindings', 'keyboard', 'hotkeys', 'keymap'],
  usage: ['limits', 'quota', 'status bar', 'rate limit'],
  privacy: ['telemetry', 'analytics'],
  updates: ['version', 'upgrade']
}
