/** Translated text for the Source Control button, its reasons and the menu's hints (explicit keys for lint:keys). */
import type { TFunction } from 'i18next'
import type { PrStep } from './createPr'
import type { MenuItem, Primary, ScmOp } from './decision'

/** A button's or menu row's label. */
export function actionLabel(t: TFunction, id: ScmOp | MenuItem['id']): string {
  const labels: Record<ScmOp | MenuItem['id'], string> = {
    commit: t('scm.action.commit'),
    publish: t('scm.action.publish'),
    publishRepo: t('scm.action.publishRepo'),
    push: t('scm.action.push'),
    pull: t('scm.action.pull'),
    sync: t('scm.action.sync'),
    forcePush: t('scm.action.forcePush'),
    createPr: t('scm.action.createPr'),
    createPrDetails: t('scm.action.createPrDetails'),
    fastForward: t('scm.action.fastForward'),
    fetch: t('scm.action.fetch'),
    commitPush: t('scm.action.commitPush'),
    commitForcePush: t('scm.action.commitForcePush'),
    commitSync: t('scm.action.commitSync'),
    amend: t('scm.action.amend')
  }
  return labels[id]
}

/** The button's tooltip: why it does what it does, or why it can't. */
export function reasonText(t: TFunction, p: Primary, upstream: string | null): string {
  switch (p.reason) {
    case 'committing':
      return t('scm.reason.committing')
    case 'inProgress':
      return t('scm.reason.inProgress')
    case 'conflicts':
      return t('scm.reason.conflicts')
    case 'commitStaged':
      return t('scm.reason.commitStaged')
    case 'enterMessage':
      return t('scm.reason.enterMessage')
    case 'commitPush':
      return t('scm.reason.commitPush')
    case 'tickFiles':
      return t('scm.reason.tickFiles')
    case 'noBranch':
      return t('scm.reason.noBranch')
    case 'checkingPr':
      return t('scm.reason.checkingPr')
    case 'merged':
      return t('scm.reason.merged')
    case 'publish':
      return t('scm.reason.publish')
    case 'publishRepo':
      return t('scm.reason.publishRepo')
    case 'forcePush':
      return t('scm.reason.forcePush', { count: p.count, upstream })
    case 'syncCounts':
      return t('scm.reason.syncCounts', { ahead: p.ahead, behind: p.behind })
    case 'pullCount':
      return t('scm.reason.pullCount', { count: p.count })
    case 'pushCount':
      return t('scm.reason.pushCount', { count: p.count })
    case 'createPr':
      return t('scm.reason.createPr')
    case 'upToDate':
      return t('scm.reason.upToDate')
  }
}

/** What the button says while its operation runs; null while none does. */
export function busyText(t: TFunction, p: Primary): string | null {
  if (p.reason === 'committing') {
    return t('scm.reason.committing')
  }
  if (p.reason !== 'inProgress') {
    return null
  }
  return ['push', 'publish', 'publishRepo', 'forcePush'].includes(p.kind)
    ? t('scm.pr.step.push')
    : t('scm.reason.inProgress')
}

/** What Create PR is doing. */
export function stepText(t: TFunction, step: PrStep): string {
  const steps: Record<PrStep, string> = {
    message: t('scm.pr.step.message'),
    commit: t('scm.reason.committing'),
    push: t('scm.pr.step.push'),
    details: t('scm.pr.step.details'),
    create: t('scm.pr.creating')
  }
  return steps[step]
}

/** Why a menu row is greyed out. */
export function hintText(t: TFunction, hint: NonNullable<MenuItem['hint']>): string {
  const hints: Record<NonNullable<MenuItem['hint']>, string> = {
    nothingStaged: t('scm.hint.nothingStaged'),
    needsMessage: t('scm.hint.needsMessage'),
    conflicts: t('scm.hint.conflicts'),
    notPublished: t('scm.hint.notPublished'),
    upToDate: t('scm.hint.upToDate'),
    published: t('scm.hint.published'),
    pullFirst: t('scm.hint.pullFirst'),
    noCommit: t('scm.hint.noCommit')
  }
  return hints[hint]
}
