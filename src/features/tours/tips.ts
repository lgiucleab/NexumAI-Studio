/**
 * Feature tips: a one-per-launch dialog announcing a feature (spec 4.6). The mechanism only; the
 * first tips come with the Phase 4 features worth announcing.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** One tip; its copy and visual come with the feature. */
export type FeatureTip = { id: string }

/** What decides whether a tip opens at launch. */
export type TipState = {
  seen: string[]
  /** Tips whose feature is already set up; they never show. */
  completed: string[]
  /** A tip already opened this launch. */
  promptedThisLaunch: boolean
  /** A tour or a dialog is showing. */
  busy: boolean
}

/** The tips, in priority order. Empty until Phase 4. */
export const FEATURE_TIPS: FeatureTip[] = []

/** The tip to open now, or null: at most one a launch, the first not seen and not set up. */
export function pickTip(tips: FeatureTip[], s: TipState): FeatureTip | null {
  if (s.promptedThisLaunch || s.busy) {
    return null
  }
  return tips.find((tip) => !s.seen.includes(tip.id) && !s.completed.includes(tip.id)) ?? null
}
