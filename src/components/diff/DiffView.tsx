/**
 * Every diff in the app, drawn by @pierre/diffs as Orca draws its chat edit cards: one column,
 * line numbers, + / − marks, words changed inside a line, and code coloured by the shared
 * highlighter with VS Code's Light+ / Dark+. Review comments ride on its line annotations.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import {
  registerCustomTheme,
  type AnnotationSide,
  type DiffLineAnnotation,
  type SelectedLineRange
} from '@pierre/diffs'
import { FileDiff, type FileDiffOptions } from '@pierre/diffs/react'
import { PlusIcon } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import {
  ensurePierreHighlightsLoaded,
  isPierreHighlightsReady,
  subscribePierreHighlightsReady
} from '../../lib/syntax/pierre-loader'
import { currentTheme, onThemeChange } from '../../lib/theme'
import { withAppColors } from '../../lib/themes/highlighter'
import { PlainPatch } from './PlainPatch'
import { toFileDiff } from './file-diff'
import { FIND_CSS } from './find'
import { MARKS_CSS, markLines } from './marks'
import { SPACES_CSS, markSpaces } from './spaces'

const LIGHT_THEME = 'nexum-light-plus'
const DARK_THEME = 'nexum-dark-plus'
const FOREGROUND = 'var(--foreground)'

for (const [name, load] of [
  [LIGHT_THEME, () => import('@pierre/highlights/themes/light-plus')],
  [DARK_THEME, () => import('@pierre/highlights/themes/dark-plus')]
] as const) {
  registerCustomTheme(name, async () => withAppColors((await load()).default), 'zed')
}

/** Orca's chat diff options; Nexum's are the same but for file headers, drawn by the callers. */
const OPTIONS = {
  theme: { light: LIGHT_THEME, dark: DARK_THEME },
  preferredHighlighter: 'highlights',
  // Longer changed-line pairs get no word marks; shorter ones stay under a millisecond.
  maxLineDiffLength: 300,
  diffStyle: 'unified',
  overflow: 'wrap',
  disableFileHeader: true,
  hunkSeparators: 'simple',
  diffIndicators: 'classic',
  // Rows take the app's diff tints as they are; the library otherwise fades them toward the surface.
  unsafeCSS:
    '[data-line],[data-no-newline],[data-gutter-buffer],[data-column-number]{--mix-light:0%;--mix-dark:0%}'
} as const satisfies FileDiffOptions<undefined, undefined>

const CSS = OPTIONS.unsafeCSS + MARKS_CSS + FIND_CSS

/** No line has a bar. */
const NO_MARKS: ReadonlyMap<number, string> = new Map()

/** `color` at `percent` over the surface, for the row tints. */
const tint = (color: string, percent: number) =>
  `color-mix(in oklab, var(${color}) ${percent}%, transparent)`

/** The app's tokens for the diff's shadow root; custom properties inherit across it. */
const STYLE: React.CSSProperties & Record<`--${string}`, string> = {
  colorScheme: 'inherit',
  '--diffs-font-family': 'var(--font-mono)',
  '--diffs-font-size': '12.5px',
  '--diffs-line-height': '1.65',
  '--diffs-tab-size': '4',
  '--diffs-gap-block': '0px',
  '--diffs-light-bg': 'transparent',
  '--diffs-dark-bg': 'transparent',
  '--diffs-bg-context-override': 'transparent',
  '--diffs-bg-context-gutter-override': 'transparent',
  '--diffs-bg-buffer-override': 'transparent',
  '--diffs-bg-separator-override': 'var(--border)',
  '--diffs-light': FOREGROUND,
  '--diffs-dark': FOREGROUND,
  '--diffs-fg-number-override': 'var(--faint)',
  '--diffs-addition-color-override': 'var(--green)',
  '--diffs-deletion-color-override': 'var(--red)',
  '--diffs-modified-color-override': 'var(--accent)',
  '--diffs-bg-addition-override': tint('--green', 12),
  '--diffs-bg-deletion-override': tint('--red', 12),
  '--diffs-bg-addition-number-override': tint('--green', 20),
  '--diffs-bg-deletion-number-override': tint('--red', 20),
  '--diffs-bg-addition-emphasis-override': tint('--green', 32),
  '--diffs-bg-deletion-emphasis-override': tint('--red', 32)
}

/** A clicked line: its number on that side, and the side (removed lines are on `deletions`). */
export type DiffLineTarget = { lineNumber: number; side: AnnotationSide }

/** From the line a range was begun on to the one it was ended on. */
export type DiffRange = { from: DiffLineTarget; to: DiffLineTarget }

/** Props: the file's path (its language), the patch, and optional notes under lines. */
export type DiffViewProps<A> = {
  path: string
  patch: string
  annotations?: DiffLineAnnotation<A>[]
  renderAnnotation?: (annotation: DiffLineAnnotation<A>) => ReactNode
  onLineNumberClick?: (line: DiffLineTarget) => void
  onLineClick?: (line: DiffLineTarget) => void
  /** Numbers dragged over, or a second one clicked with Shift. */
  onRange?: (range: DiffRange) => void
  /** The lines drawn as picked. */
  picked?: DiffRange
  /** Lines (by their number now) with a bar beside them, and what hovering it says. */
  marks?: ReadonlyMap<number, string>
  /** Spaces and tabs drawn as marks. */
  spaces?: boolean
  /** Before and after next to each other. */
  split?: boolean
  className?: string
}

/** The + on a line's number, and part of it. The keyboard has buttons of its own. */
const plus = () => (
  <span
    aria-hidden
    className="-me-3 grid size-[1.65em] cursor-pointer place-items-center rounded bg-theme-accent-fill text-theme-accent-foreground"
  >
    <PlusIcon className="size-3.5" />
  </span>
)

/** The library's range as the app's; it names the end's side only when it is another. */
const rangeOf = (r: SelectedLineRange): DiffRange => {
  const side = r.side ?? 'additions'
  return {
    from: { lineNumber: r.start, side },
    to: { lineNumber: r.end, side: r.endSide ?? side }
  }
}

/** Whether a range is one line. */
const isLine = (r: SelectedLineRange) => r.start === r.end && (r.endSide ?? r.side) === r.side

/** The app theme, following its changes. */
function useAppTheme() {
  const [theme, setTheme] = useState(currentTheme)
  useEffect(() => onThemeChange(setTheme), [])
  return theme
}

/** One file's patch as a diff; plain text until the highlighter loads or when it is no diff. */
export default function DiffView<A>({
  path,
  patch,
  annotations,
  renderAnnotation,
  onLineNumberClick,
  onLineClick,
  onRange,
  picked,
  marks,
  spaces = false,
  split = false,
  className
}: DiffViewProps<A>) {
  const ready = useSyncExternalStore(subscribePierreHighlightsReady, isPierreHighlightsReady)
  const theme = useAppTheme()
  const fileDiff = useMemo(() => toFileDiff(path, patch), [path, patch])
  // Marks can come after the lines are drawn, and are put on again with every drawing.
  const drawn = useRef<HTMLElement>(null)
  const latest = useRef(marks)
  latest.current = marks
  const mark = useCallback((node: HTMLElement | null) => {
    if (node) {
      markLines(node.shadowRoot ?? node, latest.current ?? NO_MARKS)
    }
  }, [])
  useEffect(() => mark(drawn.current), [marks, mark])
  const options = useMemo(() => {
    const ranged = onRange && ((r: SelectedLineRange) => onRange(rangeOf(r)))
    return {
      ...OPTIONS,
      themeType: theme,
      diffStyle: split ? ('split' as const) : OPTIONS.diffStyle,
      unsafeCSS: spaces ? CSS + SPACES_CSS : CSS,
      onPostRender: (node: HTMLElement) => {
        drawn.current = node
        mark(node)
        if (spaces) {
          markSpaces(node.shadowRoot ?? node)
        }
      },
      enableLineSelection: !!onRange,
      enableGutterUtility: !!onRange,
      // One line is a click, which comes by itself.
      onLineSelectionEnd: ranged && ((r: SelectedLineRange | null) => r && !isLine(r) && ranged(r)),
      onLineNumberClick: onLineNumberClick
        ? (p: { lineNumber: number; annotationSide: AnnotationSide; event: MouseEvent }) =>
            // With Shift it is the end of a range.
            (onRange && p.event.shiftKey) ||
            onLineNumberClick({ lineNumber: p.lineNumber, side: p.annotationSide })
        : undefined,
      onLineClick: onLineClick
        ? (p: { lineNumber: number; annotationSide: AnnotationSide }) =>
            onLineClick({ lineNumber: p.lineNumber, side: p.annotationSide })
        : undefined
    }
  }, [theme, spaces, split, mark, onLineNumberClick, onLineClick, onRange])
  // Diffs tokenize only once the shared highlighter is up (the library uses its module).
  useEffect(() => void ensurePierreHighlightsLoaded().catch(() => {}), [])
  if (!fileDiff || !ready) {
    return <PlainPatch patch={patch} className={className} />
  }
  return (
    <FileDiff<A, undefined>
      // Its marks go only with the drawn lines themselves.
      key={`${spaces} ${split}`}
      fileDiff={fileDiff}
      options={options}
      style={STYLE}
      className={className}
      lineAnnotations={annotations}
      selectedLines={
        picked
          ? {
              start: picked.from.lineNumber,
              side: picked.from.side,
              end: picked.to.lineNumber,
              endSide: picked.to.side
            }
          : null
      }
      renderAnnotation={renderAnnotation}
      renderGutterUtility={onRange && plus}
    />
  )
}
