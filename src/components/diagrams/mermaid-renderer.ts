/**
 * Mermaid diagrams drawn by pele as sanitized, themeable SVG: one renderer per window that loads
 * pele and each diagram type on first use, then draws synchronously.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { MARKDOWN_MATH_KATEX_SETTINGS } from '../../lib/markdown/math-rules'

type MathMarkup = { html: string; width: number; height: number }
type MathResolver = (tex: string, size: number) => MathMarkup | null
type DrawnSvg = { svg: string; width: number; height: number }
type RenderOptions = typeof RENDER_OPTIONS & { idPrefix: string; math?: MathResolver }
type KatexOptions = typeof MARKDOWN_MATH_KATEX_SETTINGS & {
  displayMode: boolean
  output: 'mathml'
  throwOnError: boolean
}
type Pele = {
  render(source: string, options: RenderOptions): DrawnSvg
  detectType(source: string): string | null
  registered(type: string): boolean
  forgetTextWidths(): void
  // Only `pele/lazy` has it; full `pele` registers every diagram type up front.
  load?(type: string | null): Promise<unknown>
}
type Engine = {
  pele: Pele
  purify: { sanitize(svg: string, config: typeof MERMAID_SVG_SANITIZE_CONFIG): string }
}
type Katex = { renderToString(tex: string, options: KatexOptions): string }
/** Sanitized SVG; throws a PeleError, whose message is safe to show as text, for source it can't draw. */
export type MermaidRenderer = (source: string, idPrefix: string) => DrawnSvg

const RENDER_OPTIONS = {
  // System faces only: an expanded or exported diagram can't load the app's web font.
  fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
  fontFamilyMono: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
  // Mermaid 11's bounds: 500 flowchart edges, and 50,000 characters counted after comments were
  // stripped (pele counts the raw source, so allow room for comments).
  maxEdges: 500,
  limit: 100_000,
  images: false
}

// Pele escapes label text, so only our KaTeX MathML labels need HTML inside foreignObject.
export const MERMAID_SVG_SANITIZE_CONFIG = {
  USE_PROFILES: { html: true, svg: true, mathMl: true },
  FORBID_TAGS:
    'style image form input button select textarea datalist option optgroup fieldset legend label output'.split(
      ' '
    ),
  ADD_TAGS: ['foreignobject'],
  HTML_INTEGRATION_POINTS: { foreignobject: true }
}

const hasMath = (source: string): boolean => source.includes('$$')

/** Typesets `$$…$$` labels as MathML, measured off-page so pele can size the node around them. */
function createMathResolver(katex: Katex): MathResolver {
  // Before Chromium 109 (older Android WebViews) MathML lays out as plain text; the TeX reads better.
  if (typeof MathMLElement === 'undefined') {
    return () => null
  }
  const typeset = new Map<string, MathMarkup | null>()
  const probe = document.createElement('div')
  probe.style.cssText =
    'position:absolute;left:-9999px;top:0;visibility:hidden;display:inline-block;white-space:nowrap'
  return (tex, size) => {
    const key = `${size}:${tex}`
    const cached = typeset.get(key)
    if (cached !== undefined) {
      return cached
    }
    let markup: MathMarkup | null = null
    try {
      document.body.append(probe)
      probe.style.fontSize = `${size}px`
      probe.innerHTML = katex.renderToString(tex, {
        ...MARKDOWN_MATH_KATEX_SETTINGS,
        displayMode: true,
        output: 'mathml',
        throwOnError: true
      })
      const expression = probe.querySelector('math')
      // The annotation repeats the TeX; some engines render it as visible text.
      expression?.querySelector('annotation')?.remove()
      if (expression) {
        const { width, height } = expression.getBoundingClientRect()
        markup = { html: expression.outerHTML, width, height }
      }
    } catch {
      // TeX KaTeX can't parse stays as its source text.
    } finally {
      probe.remove()
      probe.replaceChildren()
    }
    // shortcut: cleared whole past 500 labels, rather than least recently used.
    if (typeset.size >= 500) {
      typeset.clear()
    }
    typeset.set(key, markup)
    return markup
  }
}

/** Loads the renderer once per window (pele, DOMPurify, KaTeX for math labels on demand), so every later diagram draws synchronously in its first render. */
export function createMermaidRendererStore(
  loadEngine: () => Promise<Engine>,
  loadKatex: () => Promise<Katex>
) {
  let pele: Pele | null = null
  // Each renderer stays the same once built, so components can memoize on it.
  let plain: MermaidRenderer | null = null
  let withMath: MermaidRenderer | null = null
  let draws = 0
  let enginePromise: Promise<Engine> | null = null
  const loads = new Map<string, Promise<void>>()
  const listeners = new Set<() => void>()
  // React reads the snapshot on every render; detecting the type preprocesses the whole source.
  // shortcut: cleared whole past 500 sources, rather than least recently used by bytes as Orca does.
  const readCache = new Map<string, MermaidRenderer | null>()
  const notify = (): void => {
    readCache.clear()
    listeners.forEach((listener) => listener())
  }

  // A failed chunk load may succeed on the next diagram, so neither keeps a rejection.
  function loadOnce(key: string, start: () => Promise<void>): Promise<void> {
    let promise = loads.get(key)
    if (!promise) {
      promise = start()
      promise.catch(() => loads.delete(key))
      loads.set(key, promise)
    }
    return promise
  }

  function loadEngineOnce(): Promise<Engine> {
    enginePromise ??= loadEngine().then(
      (loaded) => {
        pele = loaded.pele
        plain = renderer(loaded, null)
        notify()
        return loaded
      },
      (error: unknown) => {
        enginePromise = null
        throw error
      }
    )
    return enginePromise
  }

  function diagramType(core: Pele, source: string): string | null {
    try {
      return core.detectType(source)
    } catch {
      return null // Malformed front matter: render reports it.
    }
  }

  const renderer =
    ({ pele: core, purify }: Engine, math: MathResolver | null): MermaidRenderer =>
    (source, idPrefix) => {
      // Pele caches label widths per font forever and a diagram can set any size; forget them now and then.
      draws += 1
      if (draws % 500 === 0) {
        core.forgetTextWidths()
      }
      const { svg, width, height } = core.render(source, {
        ...RENDER_OPTIONS,
        idPrefix,
        ...(math ? { math } : {})
      })
      // Pele escapes labels and filters links; sanitize anyway as defence in depth.
      return { svg: purify.sanitize(svg, MERMAID_SVG_SANITIZE_CONFIG), width, height }
    }

  return {
    /** For useSyncExternalStore: notifies once per part of the renderer that finishes loading. */
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    read: (source: string): MermaidRenderer | null => {
      if (!pele) {
        return null
      }
      const cached = readCache.get(source)
      if (cached !== undefined) {
        return cached
      }
      const type = pele.load ? diagramType(pele, source) : null
      // An unknown type renders at once, so its error shows.
      const ready = type && !pele.registered(type) ? null : hasMath(source) ? withMath : plain
      if (readCache.size >= 500) {
        readCache.clear()
      }
      readCache.set(source, ready)
      return ready
    },
    load: async (source: string): Promise<void> => {
      const engine = await loadEngineOnce()
      const core = engine.pele
      const type = core.load ? diagramType(core, source) : null
      await Promise.all([
        // Each diagram type is its own small chunk, so a chat of flowcharts loads only the flowchart code.
        core.load &&
          loadOnce(`type:${type}`, async () => {
            await core.load?.(type)
            notify()
          }),
        hasMath(source) &&
          loadOnce('math', () =>
            // Without KaTeX (a missing chunk), math labels draw as their TeX until reload.
            loadKatex()
              .then(createMathResolver, () => null)
              .then((math) => {
                withMath = renderer(engine, math)
                notify()
              })
          )
      ])
    }
  }
}

/** The app's one renderer; pele and its diagram types load on first use, each type its own chunk. */
export const mermaidRenderer = createMermaidRendererStore(
  async () => {
    const [pele, purify] = await Promise.all([import('pele/lazy'), import('dompurify')])
    return { pele, purify: purify.default }
  },
  async () => (await import('katex')).default
)
