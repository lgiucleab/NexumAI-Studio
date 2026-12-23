/** The bar under the review: how many comments wait, and Copy, Discard and Send to agent. */
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../components/ui/button'
import type { GitTarget } from '../../lib/api'
import { CommentNote } from './CommentParts'
import { discardComments, promptOf, sendComments, useCommentsOf } from './comments'

/** How many comments wait on a file, in the list of files; nothing when there are none. */
export function CommentCount({ target, path }: { target: GitTarget; path: string }) {
  const { t } = useTranslation()
  const n = useCommentsOf(target).filter((c) => c.path === path && !c.sent).length
  if (n === 0) {
    return null
  }
  const label = t('review.commentCount', { n })
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="rounded-full bg-default px-1.5 text-[11px] text-muted-foreground"
    >
      {n}
    </span>
  )
}

/** The comments on files that are not among `listed` any more: they still go to the agent. */
export function OtherComments({ target, listed }: { target: GitTarget; listed: string[] }) {
  const others = useCommentsOf(target).filter((c) => !listed.includes(c.path))
  return [...new Set(others.map((c) => c.path))].map((path) => (
    <section key={path} aria-label={path} className="mb-3">
      <div className="mb-1 truncate font-mono text-[12.5px] text-faint">{path}</div>
      {others
        .filter((c) => c.path === path)
        .map((c) => (
          <CommentNote key={c.id} target={target} comment={c} />
        ))}
    </section>
  ))
}

/** The bar; nothing without comments. */
export function CommentsBar({ target }: { target: GitTarget }) {
  const { t } = useTranslation()
  const comments = useCommentsOf(target)
  const waiting = comments.filter((c) => !c.sent).length
  if (comments.length === 0) {
    return null
  }
  const copy = async () => {
    await navigator.clipboard.writeText(await promptOf(target))
    toast.success(t('review.copied'))
  }
  return (
    <footer className="flex items-center gap-3 border-t border-border px-4 py-2 text-[13.5px]">
      <span>{t('review.commentCount', { n: waiting })}</span>
      <span className="text-[12.5px] text-faint">{t('review.pickHint')}</span>
      <div className="ml-auto flex items-center gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => discardComments(target)}>
          {t('review.discard')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={waiting === 0}
          onClick={() => void copy()}
        >
          {t('review.copy')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={waiting === 0}
          onClick={() => void sendComments(target)}
        >
          {t('review.sendToAgent')}
        </Button>
      </div>
    </footer>
  )
}
