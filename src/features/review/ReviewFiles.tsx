/** Review's list of files, each with how it stands: its comments, to check, kept or in conflict. */
import { useTranslation } from 'react-i18next'
import type { GitTarget } from '../../lib/api'
import { cn } from '../../lib/cn'
import { useCommentsOf } from './comments'
import { useReviewView } from './view'

/** A file in the list; a comparison knows nothing of what is kept. */
export type Listed = { path: string; code: string; staged?: boolean; unstaged?: boolean }

/** Whether all of a file is kept. */
export const isKept = (f: Listed) => f.code !== 'U' && !!f.staged && !f.unstaged

/** Whether a file is a test, by the names the usual tools look for. */
export const isTest = (path: string) =>
  /(^|\/)(tests?|__tests__|specs?|e2e)\/|[._-](test|spec)\.[^/]+$|(^|\/)test_[^/]+$|Tests?\.(java|kt|cs|swift)$/.test(
    path
  )

/** The list, and how to comment under it. */
export function ReviewFiles(p: {
  target: GitTarget
  files: Listed[]
  /** Compared with something else: nothing is kept or left to check. */
  compared: boolean
  picked: string | null
  onPick: (path: string) => void
}) {
  const { t } = useTranslation()
  const comments = useCommentsOf(p.target).filter((c) => !c.sent)
  const hideTests = useReviewView((s) => s.hideTests)
  // The open file stays, and so does a conflict: the merge waits for it.
  const shown = p.files.filter(
    (f) => !hideTests || !isTest(f.path) || f.path === p.picked || f.code === 'U'
  )
  const hidden = p.files.length - shown.length
  /** How the file stands. */
  const state = (f: Listed) => {
    const count = comments.filter((c) => c.path === f.path).length
    if (f.code === 'U') {
      return <span className="text-red-text">{t('changes.status.U')}</span>
    }
    if (count > 0) {
      return <span className="text-foreground">{t('review.comments', { count })}</span>
    }
    if (p.compared) {
      return null
    }
    return isKept(f) ? <span className="text-green">{t('review.kept')}</span> : t('review.toCheck')
  }
  return (
    <nav
      aria-label={t('review.files')}
      className="flex w-60 shrink-0 flex-col border-r border-border"
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {hidden > 0 && (
          <p className="px-2 pb-1.5 text-[12px] text-muted-foreground">
            {t('review.testsHidden', { count: hidden })}
          </p>
        )}
        {shown.map((f) => {
          const at = f.path.lastIndexOf('/')
          const isNew = f.code === '?' || f.code === 'A'
          return (
            <button
              key={f.path}
              type="button"
              title={f.path}
              aria-current={f.path === p.picked}
              onClick={() => p.onPick(f.path)}
              className={cn(
                'flex w-full flex-col rounded-md px-2 py-1.5 text-left outline-none hover:bg-default focus-visible:ring-1 focus-visible:ring-ring',
                f.path === p.picked && 'bg-default'
              )}
            >
              <span className="flex w-full items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                  {f.path.slice(at + 1)}
                </span>
                <span className="shrink-0 text-[12px] text-muted-foreground">{state(f)}</span>
              </span>
              <span className="flex w-full gap-2 text-[12px] text-faint">
                {at > 0 && <span className="truncate">{f.path.slice(0, at)}</span>}
                {isNew && <span className="shrink-0 text-green">{t('review.new')}</span>}
              </span>
            </button>
          )
        })}
      </div>
      {p.files.length > 0 && (
        <p className="border-t border-border px-4 py-2 text-[12px] text-faint">
          {t('review.pickHint')}
        </p>
      )}
    </nav>
  )
}
