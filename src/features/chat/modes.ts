/** The permission modes offered before a CLI runs: New team and automations pick from them. */
import type { ClientKind } from '../../lib/api'

/**
 * The modes each CLI offers, as sent to it (`null` = Claude's "Ask before
 * edits", another CLI's own default). The rest report theirs only once they run.
 */
export function modes(client: ClientKind): (string | null)[] {
  switch (client) {
    case 'claude':
      return [null, 'acceptEdits', 'plan']
    case 'open_code':
      return ['build', 'plan']
    case 'codex':
      return [null, 'read-only', 'auto']
    default:
      return [null]
  }
}

/** The text key of a mode of `client`. */
export function modeKey(mode: string | null, client: ClientKind): string {
  return `chat.options.${mode ?? (client === 'claude' ? 'ask' : 'defaultModel')}`
}
