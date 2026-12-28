/**
 * The composer's own `/` commands (Phase 4 §6.2.6): Nexum runs them, the agent never sees them.
 * `/plan` turns plan mode on, `/btw` and `/side` ask beside the chat, `/fork` copies the chat,
 * `/mcp` shows its MCP servers, `/clear` has the agent forget it, `/goal` has Codex work until it
 * is reached.
 */

/** One of Nexum's commands. */
export type OwnCommand = 'plan' | 'fork' | 'btw' | 'side' | 'mcp' | 'clear' | 'goal'

/** The command `text` starts with, once a space follows it, and what comes after. `/fork`,
 * `/clear` and `/mcp` take no text, so they only run when sent. */
export function takeCommand(
  text: string,
  own: readonly OwnCommand[]
): { command: OwnCommand; rest: string } | null {
  const found = /^\/(plan|btw|side)\s+/.exec(text)
  const command = own.find((c) => c === found?.[1])
  return found && command ? { command, rest: text.slice(found[0].length) } : null
}

/** The mode of a CLI's own list that only plans; some name a mode by a URL ending in `#name`. */
export const planModeOf = (modes: readonly string[]) => modes.find((m) => /(^|[#/])plan$/i.test(m))
