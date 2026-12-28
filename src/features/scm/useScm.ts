/**
 * The Source Control panel's state and operations for one target: what runs
 * (one operation at a time), the last one (for the failure card's title), the
 * branch's PR and the base a new one proposes, which files go into the next save,
 * and every action of the button and its menu, with the force-push and amend confirms.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as api from '../../lib/api'
import type { ApiError, GitStatus, GitTarget, PrInfo, Session } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { createPr, failedAttempt, forgetAttempt, hasText, type PrStep } from './createPr'
import type { MenuItem, ScmOp } from './decision'
import type { Confirm } from './ConfirmDialog'
import { discardConfirm } from './discard'
import { tickOf } from './rows'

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
  /** The Publish to GitHub dialog is open. */
  const [publishing, setPublishing] = useState(false)
  /** What Create PR is doing. */
  const [step, setStep] = useState<PrStep | null>(null)
  /** The files left out while git has nothing staged. */
  const [left, setLeft] = useState<Set<string>>(() => new Set())
  const branch = st?.branch ?? null
  const files = st?.files ?? []
  const staged = files.some((f) => f.index)
  const ticked = files.filter((f) => tickOf(f, staged, left) !== false)
  /** What a save stages first: nothing when the user (or git) picked files already. */
  const toStage = staged ? [] : ticked.map((f) => f.path)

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

  /** Runs `fn` with the ticked files staged; when it fails they are as they were. */
  const withStaged = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (toStage.length > 0) {
      await api.scmPaths('stage', target, toStage)
    }
    try {
      return await fn()
    } catch (e) {
      // Left staged, they would change what the next save takes.
      if (toStage.length > 0) {
        await api.scmPaths('unstage', target, toStage).catch(() => undefined)
      }
      throw e
    }
  }
  /** Commits the ticked files; with no text the chat's CLI writes it first. */
  const commit = async (amend: boolean) => {
    let stopped = false
    const ok = await run('commit', () =>
      withStaged(async () => {
        let text = message
        if (!amend && !text.trim() && session) {
          setStep('message')
          text = await api.gitWriteMessage(session.id, target.repo)
          // Kept for another try, and for whoever fixes what a hook found.
          setMessage(text)
          setStep(null)
        }
        await api.scmCommit(target, text, amend)
      }).catch((e: ApiError) => {
        // Stopped from Background tasks: nothing to report.
        if (e.code !== 'task.stopped') {
          throw e
        }
        stopped = true
      })
    )
    setStep(null)
    if (ok && !stopped) {
      setMessage('')
    }
    return ok && !stopped
  }
  /** The text for the ticked files, written by the chat's CLI; null when it could not. */
  const write = async (): Promise<string | null> => {
    if (!session) {
      return null
    }
    const ask = () => useApp.getState().writeMessage(session.id, target.repo)
    if (staged || left.size === 0) {
      return ask()
    }
    let text: string | null = null
    await run('files', async () => {
      await api.scmPaths('stage', target, toStage)
      try {
        text = await ask()
      } finally {
        await api.scmPaths('unstage', target, toStage)
      }
    })
    return text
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
    if (!st || !base || !hasText({ target, st, session, left })) {
      return setComposer(true)
    }
    const onStep = (now: PrStep) => {
      setStep(now)
      // The failure card says what was refused.
      setLastOp(now === 'commit' || now === 'push' ? now : 'createPr')
    }
    const ok = await run('createPr', () =>
      createPr({ target, st, message, setMessage, left, base, session, onStep }).catch(
        (e: ApiError) => {
          // Stopped from Background tasks: nothing to report.
          if (e.code !== 'task.stopped') {
            throw e
          }
        }
      )
    )
    setStep(null)
    if (ok) {
      await loadPr()
    }
  }

  /** The button's or a menu row's action. */
  function act(id: ScmOp | MenuItem['id']) {
    switch (id) {
      case 'commit':
        return void commit(false)
      case 'publish':
      case 'push':
        return void push('plain')
      case 'publishRepo':
        return setPublishing(true)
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

  /** Puts files into the next save or leaves them out. */
  const tick = (list: string[], on: boolean) => {
    if (staged) {
      const some = new Set(list)
      const paths = files.filter((f) => some.has(f.path) && (on ? f.work : f.index))
      if (!on && files.every((f) => !f.index || some.has(f.path))) {
        // Nothing stays staged: that means no file, not every file again.
        setLeft(new Set(files.map((f) => f.path)))
      }
      const op = on ? 'stage' : 'unstage'
      return void run('files', () =>
        api.scmPaths(
          op,
          target,
          paths.map((f) => f.path)
        )
      )
    }
    setLeft((old) =>
      on ? new Set([...old].filter((p) => !list.includes(p))) : new Set([...old, ...list])
    )
  }

  /** Undoes the changes of files, after asking (one file, new ones, deleted ones, many). */
  const discard = (list: string[], name: string) => {
    const some = new Set(list)
    const found = files.filter((f) => f.work && some.has(f.path))
    setConfirm(
      discardConfirm(
        t,
        found,
        name,
        () =>
          void run('files', () =>
            api
              .scmPaths(
                'discard',
                target,
                found.map((f) => f.path)
              )
              .catch((e: ApiError) => {
                // The rest was undone, so git didn't fail: only say what stayed.
                if (e.code !== 'git.nested_repo') {
                  throw e
                }
                toastError(e)
              })
          )
      )
    )
  }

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
    publishing,
    setPublishing,
    step,
    /** Whether what failed was Create PR, which can go on. */
    canRetry: failedAttempt(target) !== undefined,
    loadPr,
    run,
    act,
    /** How many files go into the next save, and whether one does. */
    ticked: ticked.length,
    tickFor: (path: string) => {
      const f = files.find((x) => x.path === path)
      return !!f && tickOf(f, staged, left)
    },
    tick,
    discard,
    write
  }
}
