/**
 * Colour work on drawn Mermaid diagrams: author label colours kept readable on either theme, and a
 * diagram's current colours pinned onto a copy (for the expand window, which can't inherit them).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** sRGB channels 0-255 and alpha 0-1. */
type Rgba = readonly [number, number, number, number]

const WHITE: Rgba = [255, 255, 255, 1]
const BLACK: Rgba = [0, 0, 0, 1]
const READABLE_LABEL_CONTRAST = 3

/** A computed CSS colour (`#rgb`, `#rrggbb`, `rgb()`, `rgba()`) as channels, or null. */
export function parseColor(color: string | undefined): Rgba | null {
  const value = color?.trim().toLowerCase() ?? ''
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/)
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!
    const channel = (i: number) => Number.parseInt(h.slice(i, i + 2), 16)
    return [channel(0), channel(2), channel(4), 1]
  }
  const rgb = value.match(/^rgba?\(([^)]+)\)$/)
  if (!rgb) {
    return null
  }
  const parts = rgb[1]!
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number)
  if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) {
    return null
  }
  return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1]
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
function luminance([r, g, b]: Rgba): number {
  const channel = (value: number) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** WCAG contrast ratio between two opaque colours. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const first = luminance(a)
  const second = luminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

/** Whether a drawn diagram has label colours its author set, the only ones `readableMermaidLabels` changes. */
export function mermaidSvgHasAuthoredLabelColors(svg: string): boolean {
  return /<(?:text|tspan)\b[^>]*\sstyle="[^"]*fill:/.test(svg)
}

/**
 * Authors pick label colours for a light theme, so `color:#000` vanishes on a dark node: swaps such
 * a label to pele's on-light or on-dark text colour. Rerun on theme change; the authored colour is kept.
 */
export function readableMermaidLabels(svg: SVGSVGElement): void {
  for (const label of svg.querySelectorAll<SVGElement>(
    'text[style*="fill"], tspan[style*="fill"]'
  )) {
    const authored = (label.dataset.authoredFill ??= label.style.fill)
    label.style.fill = authored
    const shape = label
      .closest('.pele-node, .pele-cluster, .pele-edge-label')
      ?.querySelector('rect, polygon, path, circle, ellipse')
    const fill = shape ? parseColor(getComputedStyle(shape).fill) : null
    const text = parseColor(getComputedStyle(label).fill)
    if (!fill || !text || contrastRatio(text, fill) >= READABLE_LABEL_CONTRAST) {
      continue
    }
    label.style.fill =
      contrastRatio(fill, WHITE) > contrastRatio(fill, BLACK)
        ? 'var(--pele-fg-on-dark, #ffffff)'
        : 'var(--pele-fg-on-light, #1f1f1f)'
  }
}

const PELE_COLOR_VARIABLES = [
  ...'bg fg fg-on-light fg-on-dark muted line surface surface-alt border accent critical'.split(
    ' '
  ),
  ...Array.from({ length: 8 }, (_, index) => `series-${index + 1}`)
].map((name) => `--pele-${name}`)

/** Pins the diagram's current colours onto `target` (a copy of `svg`); returns its background. */
function pinMermaidColors(svg: SVGSVGElement, target: SVGElement): string {
  const computed = getComputedStyle(svg)
  for (const name of PELE_COLOR_VARIABLES) {
    const value = computed.getPropertyValue(name).trim()
    if (value) {
      target.style.setProperty(name, value)
    }
  }
  return computed.getPropertyValue('--pele-bg').trim()
}

/** A drawn diagram as standalone SVG markup with its current colours, for the expand window. */
export function standaloneMermaidSvg(svg: SVGSVGElement): { svg: string; background: string } {
  const element = svg.cloneNode(true)
  const background = element instanceof SVGElement ? pinMermaidColors(svg, element) : ''
  return { svg: new XMLSerializer().serializeToString(element), background }
}
