/** How Review draws its diffs, kept on this device: the choices of its ⋯ menu. */
import { create } from 'zustand'

const KEY = 'nexum.reviewView'

/** The choices. */
export type ReviewView = {
  /** Spaces and tabs drawn as marks. */
  spaces: boolean
  /** Changes of spaces alone left out. */
  ignoreSpace: boolean
  /** The lines between the changes folded. */
  fold: boolean
  /** Lines agents wrote marked. */
  agents: boolean
  /** Before and after next to each other, where there is room. */
  split: boolean
  /** Test files left out of the list. */
  hideTests: boolean
}

const DEFAULTS: ReviewView = {
  spaces: false,
  ignoreSpace: false,
  fold: true,
  agents: true,
  split: false,
  hideTests: false
}

/** The saved choices, or the defaults when none or unreadable. */
function load(): ReviewView {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

/** Review's choices. */
export const useReviewView = create<ReviewView>()(() => load())

/** Changes and saves some choices. */
export function setReviewView(change: Partial<ReviewView>): void {
  useReviewView.setState(change)
  localStorage.setItem(KEY, JSON.stringify(useReviewView.getState()))
}
