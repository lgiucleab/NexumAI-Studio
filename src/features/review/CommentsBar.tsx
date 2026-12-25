/** Review's comments outside the diffs: those on files no longer listed, and sending them all. */
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import type { GitTarget } from '../../lib/api'
import { CommentNote } from './CommentParts'
import { sendComments, useCommentsOf } from './comments'

/** The comments on files that are not among `listed` any more: they still go to the agent. */
export function OtherComments({ target, listed }: { target: GitTarget; listed: string[] }) {
  const others = useCommentsOf(target).filter((c) => !listed.includes(c.path))
  return [...new Set(others.map((c) => c.path))].map((path) => (
    <section key={path} aria-label={path} className="mb-3">
      <div className="mb-1 truncate font-mono text-[13px] text-faint">{path}</div>
      {others
        .filter((c) => c.path === path)
        .map((c) => (
          <CommentNote key={c.id} target={target} comment={c} />
        ))}
    </section>
  ))
}

/** The screen's main button: the comments that wait go to the chat; nothing when none does. */
export function SendComments({ target }: { target: GitTarget }) {
  const { t } = useTranslation()
  const count = useCommentsOf(target).filter((c) => !c.sent).length
  if (count === 0) {
    return null
  }
  return (
    <Button type="button" size="sm" onClick={() => void sendComments(target)}>
      {t('review.sendComments', { count })}
    </Button>
  )
}
