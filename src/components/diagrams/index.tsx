/**
 * Mermaid diagrams for the rest of the app: the block and its renderer load with the first diagram,
 * and `fallback` (the source as code) shows until they arrive.
 */
import { lazy, Suspense, type ReactNode } from 'react'

const MermaidBlock = lazy(() => import('./MermaidBlock'))

/** `content` drawn as a diagram; `expandable` adds the Expand button. */
export function MermaidDiagram({
  content,
  expandable,
  fallback
}: {
  content: string
  expandable?: boolean
  fallback?: ReactNode
}) {
  return (
    <Suspense fallback={fallback ?? null}>
      <MermaidBlock content={content} expandable={expandable} />
    </Suspense>
  )
}

/** A whole .mmd / .mermaid file, centred and scrolling in its panel. */
export function MermaidFile({ content }: { content: string }) {
  return (
    <div className="h-full overflow-auto">
      <div className="mermaid-viewer-canvas">
        <MermaidDiagram content={content.trim()} expandable />
      </div>
    </div>
  )
}

/** Whether `path` is a Mermaid source file. */
export const isMermaidFile = (path: string) => /\.(mmd|mermaid)$/i.test(path)
