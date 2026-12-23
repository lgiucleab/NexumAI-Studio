/**
 * What every Nexum terminal loads on top of xterm.js (spec step 2.8): Unicode 11 character
 * widths, clickable links, search, serialize (for snapshots), inline images, ligatures when the
 * font has them, and the WebGL renderer with a fallback to the DOM renderer when WebGL can't
 * start or loses its context (WebKitGTK on Linux often can't).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { IImageAddonOptions } from '@xterm/addon-image'
import type { SearchAddon } from '@xterm/addon-search'
import type { SerializeAddon } from '@xterm/addon-serialize'
import type { WebglAddon } from '@xterm/addon-webgl'
import type { ITerminalAddon, Terminal } from '@xterm/xterm'
import { openLink } from '../api'

/** Which renderer a terminal draws with. */
export type Renderer = 'webgl' | 'dom'

/** Fonts known to carry programming ligatures (Orca's list); a substring matches variants. */
const LIGATURE_FONTS = [
  'fira code',
  'fira mono',
  'jetbrains mono',
  'jetbrainsmono',
  'cascadia code',
  'cascadia mono',
  'iosevka',
  'victor mono',
  'hasklig',
  'monoid',
  'operator mono',
  'dank mono',
  'mononoki',
  'pragmatapro',
  'recursive',
  'monolisa',
  'commit mono',
  'geist mono',
  'maple mono',
  'departure mono'
]

/** Whether the first family in a CSS font list is a known ligature font (fallbacks don't count). */
export function hasLigatures(fontFamily: string | undefined): boolean {
  const first = fontFamily
    ?.split(',')[0]
    ?.trim()
    .replace(/^['"]|['"]$/g, '')
    .toLowerCase()
  return !!first && LIGATURE_FONTS.some((font) => first.includes(font))
}

/** Each encoded image sequence is capped at 8 MB, and decoded images at 32 MB a terminal (Orca's limits). */
const IMAGE_SEQUENCE_LIMIT = 8 * 1024 * 1024
const IMAGE_STORAGE_MB = 32
const IMAGE_OPTIONS: IImageAddonOptions = {
  enableSizeReports: false,
  // xterm otherwise paints a checkerboard where a Kitty image was.
  showPlaceholder: false,
  storageLimit: IMAGE_STORAGE_MB,
  pixelLimit: (IMAGE_STORAGE_MB * 1_000_000) / 4,
  sixelSizeLimit: IMAGE_SEQUENCE_LIMIT,
  iipSizeLimit: IMAGE_SEQUENCE_LIMIT,
  kittySizeLimit: IMAGE_SEQUENCE_LIMIT
}

/**
 * Puts `term` on the WebGL renderer, or leaves it on the DOM renderer when the addon can't be
 * made or loaded. A context lost later disposes the addon, which puts xterm back on the DOM
 * renderer, and calls `onFallback`.
 */
export function attachWebgl(
  term: Pick<Terminal, 'loadAddon'>,
  Webgl: new () => WebglAddon,
  onFallback: () => void
): Renderer {
  let addon: WebglAddon | null = null
  try {
    addon = new Webgl()
    const made = addon
    made.onContextLoss(() => {
      made.dispose()
      onFallback()
    })
    term.loadAddon(made)
    return 'webgl'
  } catch {
    // No WebGL2 context, or the GPU process refused: the DOM renderer is already drawing.
    try {
      addon?.dispose()
    } catch {
      // A half-made addon may fail to dispose; nothing is left to clean up then.
    }
    onFallback()
    return 'dom'
  }
}

/** The addons a caller keeps using after setup. */
export type TerminalAddons = {
  search: SearchAddon
  serialize: SerializeAddon
  /** The renderer drawing now (WebGL until a context loss, if it started). */
  renderer: () => Renderer
}

/**
 * Loads Nexum's addons into `term`. Call it after `term.open`: WebGL needs the element. Addons
 * load from their own chunks, so xterm's extras cost nothing until the first terminal opens.
 * `webgl: false` keeps the DOM renderer (tests, where there is no GPU). `onLink` hears link
 * clicks; without it a click opens the system browser.
 */
export async function setupTerminal(
  term: Terminal,
  {
    webgl = true,
    onLink = (_event, uri) => void openLink(uri)
  }: { webgl?: boolean; onLink?: (event: MouseEvent, uri: string) => void } = {}
): Promise<TerminalAddons> {
  const [unicode, links, search, serialize, image] = await Promise.all([
    import('@xterm/addon-unicode11'),
    import('@xterm/addon-web-links'),
    import('@xterm/addon-search'),
    import('@xterm/addon-serialize'),
    import('@xterm/addon-image')
  ])
  term.loadAddon(new unicode.Unicode11Addon())
  term.unicode.activeVersion = '11'
  // Links never load in this webview: the handler picks the built-in tab or the system browser.
  term.loadAddon(new links.WebLinksAddon(onLink))
  // The same for text with an address behind it (OSC 8), which xterm would open in a new window.
  term.options.linkHandler = { activate: onLink }
  const searchAddon = new search.SearchAddon()
  const serializeAddon = new serialize.SerializeAddon()
  term.loadAddon(searchAddon)
  term.loadAddon(serializeAddon)
  loadOptional(term, () => new image.ImageAddon(IMAGE_OPTIONS))
  if (hasLigatures(term.options.fontFamily)) {
    const { TerminalLigaturesAddon } = await import('./ligatures')
    loadOptional(term, () => new TerminalLigaturesAddon())
  }
  let renderer: Renderer = 'dom'
  if (webgl) {
    const { WebglAddon } = await import('@xterm/addon-webgl')
    renderer = attachWebgl(term, WebglAddon, () => {
      renderer = 'dom'
    })
  }
  return { search: searchAddon, serialize: serializeAddon, renderer: () => renderer }
}

/** Loads an addon the terminal works without (images, ligatures); a failure leaves it out. */
function loadOptional(term: Terminal, make: () => ITerminalAddon) {
  try {
    term.loadAddon(make())
  } catch (e) {
    console.warn('[terminal] optional addon left out:', e)
  }
}
