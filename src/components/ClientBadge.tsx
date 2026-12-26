/**
 * The provider logo that marks which CLI a session or account uses. The brand
 * artwork is bundled in `src/assets/logos`; the account color lives on the ring.
 */
import antigravity from '../assets/logos/antigravity.svg'
import auggie from '../assets/logos/auggie.svg'
import claude from '../assets/logos/claude.svg'
import codex from '../assets/logos/codex.svg'
import copilot from '../assets/logos/copilot.svg'
import cursor from '../assets/logos/cursor.svg'
import droid from '../assets/logos/droid.svg'
import gemini from '../assets/logos/gemini.svg'
import goose from '../assets/logos/goose.svg'
import hermes from '../assets/logos/hermes.svg'
import kilo from '../assets/logos/kilo.svg'
import kimi from '../assets/logos/kimi.svg'
import kiro from '../assets/logos/kiro.svg'
import mimo from '../assets/logos/mimo.svg'
import omp from '../assets/logos/omp.svg'
import pi from '../assets/logos/pi.svg'
import dsh from '../assets/logos/providers/deepseek.svg'
import grok from '../assets/logos/providers/xai.svg'
import qwen from '../assets/logos/qwen.svg'
import type { ClientKind } from '../lib/api'

/** Logos with their own colours, by CLI. */
const COLOR = {
  claude,
  codex,
  gemini,
  droid,
  kiro,
  antigravity,
  omp
} satisfies Partial<Record<ClientKind, string>>

/** One-colour logos: drawn in the CLI's brand colour, or the text's. OpenCode is inlined below. */
const MONO = {
  copilot,
  cursor,
  grok,
  kimi,
  qwen,
  kilo,
  goose,
  auggie,
  hermes,
  mimo,
  dsh,
  pi
} satisfies Record<Exclude<ClientKind, keyof typeof COLOR | 'open_code'>, string>

/**
 * Each CLI's brand colour, taken from its logo (Codex: the blue of its gradient;
 * the others follow the text). Used where the provider is
 * the point, such as the top-level glow on the effort slider.
 */
const ACCENT: Partial<Record<ClientKind, string>> = {
  claude: '#d97757',
  codex: '#7a9dff',
  gemini: '#3186ff',
  kiro: '#9046ff',
  qwen: '#6950ef',
  dsh: '#5786fe'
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
  if (client in MONO) {
    // As a mask, so it takes a colour that shows in both themes.
    const mask = `url("${MONO[client as keyof typeof MONO]}") center / contain no-repeat`
    return (
      <span
        aria-hidden="true"
        className="inline-block flex-none"
        style={{
          width: size,
          height: size,
          background: clientAccent(client),
          mask,
          WebkitMask: mask
        }}
      />
    )
  }
  return (
    <img
      alt=""
      aria-hidden="true"
      src={COLOR[client as keyof typeof COLOR]}
      width={size}
      height={size}
      className="flex-none"
    />
  )
}
