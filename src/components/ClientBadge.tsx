/**
 * The provider logo that marks which CLI a session or account uses. The brand
 * artwork is bundled in `src/assets/logos` (an agent without any shows its
 * initial); the account color lives on the ring.
 */
import claude from '../assets/logos/claude.svg'
import codex from '../assets/logos/codex.svg'
import gemini from '../assets/logos/gemini.svg'
import i18n from '../i18n'
import type { ClientKind } from '../lib/api'

/** Logo file per CLI; OpenCode is inlined below so it can follow the text color. */
const LOGO: Partial<Record<ClientKind, string>> = { claude, codex, gemini }

/**
 * Each CLI's brand colour, taken from its logo (Codex: the blue of its gradient;
 * the others follow the text). Used where the provider is
 * the point, such as the top-level glow on the effort slider.
 */
const ACCENT: Partial<Record<ClientKind, string>> = {
  claude: '#d97757',
  codex: '#7a9dff',
  gemini: '#3186ff'
}

/** `client`'s brand colour. */
export const clientAccent = (client: ClientKind) => ACCENT[client] ?? 'var(--color-foreground)'

/** A `size`-pixel provider logo (decorative: the CLI name is shown next to it). */
export function ClientBadge({ client, size = 22 }: { client: ClientKind; size?: number }) {
  if (client === 'open_code') {
    return (
      <svg
        viewBox="0 0 240 300"
        width={size}
        height={size}
        aria-hidden="true"
        className="flex-none text-foreground"
      >
        <path d="M180 240H60V120H180V240Z" fill="currentColor" opacity=".45" />
        <path d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" fill="currentColor" />
      </svg>
    )
  }
  const logo = LOGO[client]
  if (!logo) {
    return (
      <span
        aria-hidden="true"
        className="grid flex-none place-items-center rounded-[25%] bg-default font-semibold text-foreground"
        style={{ width: size, height: size, fontSize: size * 0.6, lineHeight: 1 }}
      >
        {i18n.t(`clients.${client}`).charAt(0)}
      </span>
    )
  }
  return (
    <img alt="" aria-hidden="true" src={logo} width={size} height={size} className="flex-none" />
  )
}
