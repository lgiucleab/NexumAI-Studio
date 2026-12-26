/**
 * Nexum's contextual tours: short callouts pointing at real controls, shown once (spec 4.6).
 * Each step's copy lives under `tours.<tour>.<step>.{title,body}` in the i18n files.
 */

/** One callout: its copy key, what it points at (the first selector that matches), and a side. */
export type TourStep = {
  key: string
  targets: string[]
  side?: 'top' | 'right' | 'bottom' | 'left'
}

/** The tours, by id. */
export const TOURS = {
  rail: [
    { key: 'rail.workspaces', targets: ['[data-rail-item="work"]'], side: 'right' },
    {
      key: 'rail.pages',
      targets: [
        '[data-rail-item]:not([data-rail-item="work"]):not([data-rail-item="more"])',
        '[data-rail-item="more"]'
      ],
      side: 'right'
    },
    { key: 'rail.customize', targets: ['[data-rail-item="more"]'], side: 'right' }
  ],
  workspace: [
    { key: 'workspace.split', targets: ['[data-tour="chats"]'], side: 'right' },
    { key: 'workspace.parallel', targets: ['[data-tour="new-session"]'], side: 'right' }
  ],
  compare: [
    { key: 'compare.accounts', targets: ['[data-tour="compare-accounts"]'], side: 'bottom' },
    { key: 'compare.prompt', targets: ['[data-tour="compare-prompt"]'], side: 'bottom' }
  ]
} satisfies Record<string, TourStep[]>

/** A tour's id. */
export type TourId = keyof typeof TOURS

/** The step's target element, if one is on screen (not hidden, not zero-sized). */
export function findTarget(step: TourStep): HTMLElement | null {
  for (const selector of step.targets) {
    const el = document.querySelector<HTMLElement>(selector)
    if (el && el.isConnected && !el.closest('[hidden],[inert],[aria-hidden="true"]')) {
      const box = el.getBoundingClientRect()
      if (box.width > 0 || box.height > 0) {
        return el
      }
    }
  }
  return null
}
