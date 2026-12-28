/**
 * The Source Control panel's adaptive button and its menu (Orca's
 * `source-control-primary-action-decision.ts` and dropdown items), as pure
 * functions of the folder's git state. Nexum adds Amend Last Commit to the menu.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { PrInfo } from '../../lib/api'

/** An operation the panel runs; at most one at a time. */
export type ScmOp =
  | 'commit'
  | 'publish'
  | 'publishRepo'
  | 'push'
  | 'pull'
  | 'sync'
  | 'forcePush'
  | 'createPr'
  | 'fastForward'
  | 'fetch'

/** What the decision reads. */
export type ScmInput = {
  /** Files that go into the next save. */
  ticked: number
  /** There are changed files, all left out. */
  unticked: boolean
  /** There is somewhere to push. */
  remote: boolean
  conflicts: boolean
  message: boolean
  busy: ScmOp | null
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  patchEquivalent: boolean
  pr: PrInfo | null
  prLoading: boolean
  /** The branch a PR would go into. */
  base: string | null
  headPushed: boolean
  hasCommits: boolean
  /** A chat can write the commit message now. */
  canWrite: boolean
}

/** Why the button is what it is: an i18n key under `scm.reason`. */
export type Reason =
  | 'committing'
  | 'inProgress'
  | 'conflicts'
  | 'commitStaged'
  | 'commitPush'
  | 'enterMessage'
  | 'tickFiles'
  | 'noBranch'
  | 'checkingPr'
  | 'merged'
  | 'publish'
  | 'publishRepo'
  | 'forcePush'
  | 'syncCounts'
  | 'pullCount'
  | 'pushCount'
  | 'createPr'
  | 'upToDate'

/** The button. */
export type Primary = {
  kind: ScmOp | 'commitPush'
  disabled: boolean
  reason: Reason
  count?: number
  ahead?: number
  behind?: number
}

/**
 * Whether a save goes straight on to be sent: from a branch of its own that can be pushed. The
 * branch everybody shares is sent in a step of its own.
 */
function sends(s: ScmInput): boolean {
  return s.remote && !!s.branch && s.branch !== s.base && s.behind === 0 && s.pr?.state !== 'merged'
}

/** The button for this state, in Orca's order of checks. */
export function decide(s: ScmInput): Primary {
  const on = (kind: Primary['kind'], reason: Reason, extra: Partial<Primary> = {}): Primary => ({
    kind,
    disabled: false,
    reason,
    ...extra
  })
  const off = (kind: Primary['kind'], reason: Reason): Primary => ({ kind, disabled: true, reason })
  if (s.busy === 'commit') {
    return off('commit', 'committing')
  }
  if (s.busy) {
    return off(s.busy, 'inProgress')
  }
  if (s.conflicts) {
    return off('commit', 'conflicts')
  }
  if (s.ticked > 0) {
    const kind = sends(s) ? 'commitPush' : 'commit'
    if (kind === 'commitPush' && s.prLoading) {
      return off(kind, 'checkingPr')
    }
    return s.message || s.canWrite
      ? on(kind, kind === 'commit' ? 'commitStaged' : 'commitPush')
      : off(kind, 'enterMessage')
  }
  const done = off('commit', s.unticked ? 'tickFiles' : 'upToDate')
  if (!s.upstream && !s.remote) {
    return s.branch && s.hasCommits ? on('publishRepo', 'publishRepo') : done
  }
  if (!s.upstream) {
    if (!s.branch) {
      return off('commit', 'noBranch')
    }
    if (s.prLoading) {
      return off('commit', 'checkingPr')
    }
    return s.pr?.state === 'merged' ? off('commit', 'merged') : on('publish', 'publish')
  }
  if (s.ahead > 0 && s.behind > 0) {
    return s.patchEquivalent
      ? on('forcePush', 'forcePush', { count: s.ahead })
      : on('sync', 'syncCounts', { ahead: s.ahead, behind: s.behind })
  }
  if (s.behind > 0) {
    return on('pull', 'pullCount', { count: s.behind })
  }
  if (s.ahead > 0) {
    return on('push', 'pushCount', { count: s.ahead })
  }
  if (s.prLoading) {
    return off('commit', 'checkingPr')
  }
  if (canCreatePr(s)) {
    return on('createPr', 'createPr')
  }
  return done
}

/** A new PR makes sense: a branch other than the base, with no open or merged PR. */
export function canCreatePr(s: ScmInput): boolean {
  return (
    s.remote &&
    !!s.branch &&
    s.hasCommits &&
    s.branch !== s.base &&
    (!s.pr || s.pr.state === 'closed')
  )
}

/** Why Create PR can't run now. It commits and pushes first, but never forces a push. */
export function createPrHint(s: ScmInput, form = false): MenuItem['hint'] {
  if (!canCreatePr(s)) {
    return 'upToDate'
  }
  if (s.conflicts) {
    return 'conflicts'
  }
  if (s.behind > 0) {
    return 'pullFirst'
  }
  // The form has a title of its own.
  return !form && s.ticked > 0 && !s.message && !s.canWrite ? 'needsMessage' : undefined
}

/** A menu row: what it runs, and why it can't when it can't. */
export type MenuItem = {
  id:
    | 'commitPush'
    | 'commitForcePush'
    | 'commitSync'
    | 'amend'
    | 'push'
    | 'pull'
    | 'fastForward'
    | 'publish'
    | 'createPr'
    | 'createPrDetails'
    | 'forcePush'
    | 'fetch'
  disabled: boolean
  /** An i18n key under `scm.hint`. */
  hint?:
    | 'nothingStaged'
    | 'needsMessage'
    | 'conflicts'
    | 'notPublished'
    | 'upToDate'
    | 'published'
    | 'pullFirst'
    | 'noCommit'
}

/** The "Other actions" menu: Orca's rows (plus Amend), without the one the button already runs. */
export function menuItems(s: ScmInput, primary: Primary): MenuItem[] {
  const busy = s.busy !== null
  const commitHint: MenuItem['hint'] = s.conflicts
    ? 'conflicts'
    : s.ticked === 0
      ? 'nothingStaged'
      : !s.message && !s.canWrite
        ? 'needsMessage'
        : undefined
  const row = (id: MenuItem['id'], hint?: MenuItem['hint']): MenuItem => ({
    id,
    disabled: busy || hint !== undefined,
    ...(hint ? { hint } : {})
  })
  const published = s.upstream !== null
  const rows: MenuItem[] = [
    // After a rebase or an amend the remote holds only old copies: pulling would bring them back.
    s.behind > 0 && s.patchEquivalent
      ? row('commitForcePush', commitHint)
      : row('commitPush', commitHint ?? (s.behind > 0 ? 'pullFirst' : undefined)),
    row('commitSync', commitHint ?? (published ? undefined : 'notPublished')),
    // Amend needs a commit; the ticked files (or a new message) are what it changes.
    row('amend', !s.hasCommits ? 'noCommit' : s.conflicts ? 'conflicts' : undefined),
    row(
      'push',
      !published
        ? 'notPublished'
        : s.behind > 0
          ? 'pullFirst'
          : s.ahead === 0
            ? 'upToDate'
            : undefined
    ),
    row('pull', !published ? 'notPublished' : s.behind === 0 ? 'upToDate' : undefined),
    row('fastForward', !published ? 'notPublished' : s.behind === 0 ? 'upToDate' : undefined),
    row('publish', published ? 'published' : !s.branch || !s.remote ? 'notPublished' : undefined),
    row('createPr', createPrHint(s)),
    row('createPrDetails', createPrHint(s, true)),
    row('forcePush', published && s.ahead > 0 ? undefined : 'upToDate'),
    row('fetch', published ? undefined : 'notPublished')
  ]
  // Commit itself is the button's job; the rest drop out when the button already runs them.
  return rows.filter((r) => r.id !== primary.kind)
}
