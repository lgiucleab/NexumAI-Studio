/** The bar under the review: how many comments wait, and Copy, Discard and Send to agent. */
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../components/ui/button'
import type { GitTarget } from '../../lib/api'
import { discardComments, promptOf, sendComments, useCommentsOf } from './comments'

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
