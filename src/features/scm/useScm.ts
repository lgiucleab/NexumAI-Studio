/**
 * The Source Control panel's state and operations for one target: what runs
 * (one operation at a time), the last one (for the failure card's title), the
 * branch's PR and the base a new one proposes, and every action of the button
 * and its menu, with the force-push and amend confirms.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as api from '../../lib/api'
import type { ApiError, GitStatus, GitTarget, PrInfo, Session } from '../../lib/api'
import { useApp } from '../../stores/app'
import { createPr, failedAttempt, forgetAttempt, hasText, type PrStep } from './createPr'
import type { MenuItem, ScmOp } from './decision'
import type { Confirm } from './ConfirmDialog'
import type { PathOp } from './ScmFiles'

/** How often an open pull request is read again while the window is visible. */
const PR_MS = 30_000

/** Whether it can still be merged. */
export const isOpen = (pr: PrInfo) => pr.state === 'open' || pr.state === 'draft'

const SKIP_FORCE = 'nexum.scm.skipForcePushConfirm'

/** What the panel needs from the hook. */
export type Scm = ReturnType<typeof useScm>

/** State and actions for `target`; `message` is the commit box's text. */
export function useScm(
  target: GitTarget,
  st: GitStatus | null,
  message: string,
  setMessage: (text: string) => void,
  session: Session | undefined
) {
  const { t } = useTranslation()
  const gitRun = useApp((s) => s.gitRun)
  const [busy, setBusy] = useState<ScmOp | 'files' | null>(null)
  const [lastOp, setLastOp] = useState<ScmOp | 'files' | null>(null)
  const [pr, setPr] = useState<PrInfo | null>(null)
  const [prLoading, setPrLoading] = useState(true)
  const [base, setBase] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [composer, setComposer] = useState(false)
  /** What Create PR is doing. */
  const [step, setStep] = useState<PrStep | null>(null)
  const branch = st?.branch ?? null

  const loadPr = useCallback(async () => {
    setPrLoading(true)
    const [info, b] = await Promise.all([
      api.scmPrInfo(target).catch(() => null),
      api.scmPrBase(target).catch(() => null)
    ])
    setPr(info)
    setBase(b)
    setPrLoading(false)
  }, [target])
  useEffect(() => void loadPr(), [loadPr, branch])
  // Its checks move on by themselves.
  const watched = pr !== null && isOpen(pr)
  useEffect(() => {
    if (!watched) {
      return
    }
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void api.scmPrInfo(target).then(
          (info) => info && setPr(info),
          () => undefined
        )
      }
    }, PR_MS)
    return () => clearInterval(timer)
  }, [watched, target])

  /** Runs one git operation; false when git refused (its text goes to the failure card). */
  async function run(op: ScmOp | 'files', fn: () => Promise<unknown>): Promise<boolean> {
    setBusy(op)
    setLastOp(op)
    if (op !== 'createPr') {
      forgetAttempt(target)
    }
    try {
      return await gitRun(target, fn)
    } finally {
      setBusy(null)
    }
  }

  const commit = async (amend: boolean) => {
    const ok = await run('commit', () => api.scmCommit(target, message, amend))
    if (ok) {
      setMessage('')
    }
    return ok
  }
  const push = (mode: api.PushMode) =>
    run(
      mode === 'plain' && !st?.upstream ? 'publish' : mode === 'plain' ? 'push' : 'forcePush',
      () => api.scmPush(target, mode)
    ).then(async (ok) => (ok ? void (await loadPr()) : undefined))
  const remote = (op: 'pull' | 'sync' | 'fastForward' | 'fetch') =>
    run(op, () => api.scmRemote(target, op === 'fastForward' ? 'fastForward' : op))
  const forcePush = () => {
    const go = () => void push('forceWithLease')
    if (localStorage.getItem(SKIP_FORCE) === '1') {
      return go()
    }
    const upstream = st?.upstream ?? ''
    setConfirm({
      title: t('scm.force.title', { upstream }),
      text: t('scm.force.text', { upstream }),
      skip: t('scm.force.skip'),
      confirm: t('scm.force.confirm'),
      cancel: t('scm.force.cancel'),
      danger: true,
      run: (skip) => {
        if (skip) {
          localStorage.setItem(SKIP_FORCE, '1')
        }
        go()
      }
    })
  }
  const amend = () => {
    if (!st?.headPushed) {
      return void commit(true)
    }
    setConfirm({
      title: t('scm.amend.title'),
      text: t('scm.amend.text', { upstream: st.upstream ?? '' }),
      confirm: t('scm.amend.confirm'),
      cancel: t('scm.amend.cancel'),
      run: () => void commit(true)
    })
  }

  /** Commits, pushes and creates the pull request; the form when it has no base or no text. */
  const onePr = async () => {
    if (!st || !base || !hasText({ target, st, session })) {
      return setComposer(true)
    }
    const onStep = (now: PrStep) => {
      setStep(now)
      // The failure card says what was refused.
      setLastOp(now === 'commit' || now === 'push' ? now : 'createPr')
    }
    const ok = await run('createPr', () =>
      createPr({ target, st, message, setMessage, base, session, onStep }).catch((e: ApiError) => {
        // Stopped from Background tasks: nothing to report.
        if (e.code !== 'task.stopped') {
          throw e
        }
      })
    )
    setStep(null)
    if (ok) {
      await loadPr()
    }
  }

  /** The button's or a menu row's action. */
  function act(id: ScmOp | MenuItem['id']) {
    const unstaged = st?.files.filter((f) => f.work).map((f) => f.path) ?? []
    switch (id) {
      case 'commit':
        return void commit(false)
      case 'stage':
        return void run('stage', () => api.scmPaths('stage', target, unstaged))
      case 'publish':
      case 'push':
        return void push('plain')
      case 'forcePush':
        return forcePush()
      case 'pull':
      case 'sync':
      case 'fastForward':
      case 'fetch':
        return void remote(id)
      case 'createPr':
        return void onePr()
      case 'createPrDetails':
        return setComposer(true)
      case 'commitPush':
        return void commit(false).then((ok) => ok && push('plain'))
      case 'commitForcePush':
        return void commit(false).then((ok) => ok && forcePush())
      case 'commitSync':
        return void commit(false).then((ok) => ok && remote('sync'))
      case 'amend':
        return amend()
    }
  }

  /** Stages, unstages or discards paths (the discard was confirmed already). */
  const paths = (op: PathOp, list: string[]) =>
    void run('files', () => api.scmPaths(op, target, list))

  return {
    busy,
    lastOp,
    pr,
    prLoading,
    base,
    confirm,
    setConfirm,
    composer,
    setComposer,
    step,
    /** Whether what failed was Create PR, which can go on. */
    canRetry: failedAttempt(target) !== undefined,
    loadPr,
    run,
    act,
    paths
  }
}
