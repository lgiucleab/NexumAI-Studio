/** Words that find a whole settings page: English, matched in every language, never shown. */
import type { SearchableSection } from './entries'

/** Extra words for a whole page. */
export const SECTION_KEYWORDS: Partial<Record<SearchableSection, string[]>> = {
  general: ['profile', 'version', 'upgrade'],
  accounts: [
    'sign in',
    'login',
    'claude',
    'codex',
    'gemini',
    'opencode',
    'cli',
    'install',
    'copilot',
    'cursor',
    'grok',
    'goose',
    'qwen',
    'kimi',
    'kiro',
    'limits',
    'quota',
    'rate limit'
  ],
  connections: ['integrations', 'issues', 'ssh', 'mcp'],
  code: ['editor', 'terminal', 'worktree'],
  sync: ['devices', 'encryption', 'recovery key', 'backup', 'telemetry', 'analytics'],
  about: ['version', 'licenses'],
  shortcuts: ['keybindings', 'keyboard', 'hotkeys', 'keymap']
}
