/** Review's ⋯ menu: how the diffs are drawn, and copying or deleting the comments. */
import { EllipsisIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import type { GitTarget } from '../../lib/api'
import { useApp } from '../../stores/app'
import { discardComments, promptOf, useCommentsOf } from './comments'
import { setReviewView, useReviewView } from './view'

/** The button and its choices. */
export function ViewMenu({ target }: { target: GitTarget }) {
  const { t } = useTranslation()
  const comments = useCommentsOf(target)
  const copy = async () => {
    await navigator.clipboard.writeText(await promptOf(target))
    toast.success(t('review.copied'))
  }
  const view = useReviewView()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="icon-sm" aria-label={t('review.viewOptions')}>
          <EllipsisIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuCheckboxItem
          checked={view.split}
          onCheckedChange={(split) => setReviewView({ split })}
        >
          {t('review.split')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={view.hideTests}
          onCheckedChange={(hideTests) => setReviewView({ hideTests })}
        >
          {t('review.hideTests')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={view.spaces}
          onCheckedChange={(spaces) => setReviewView({ spaces })}
        >
          {t('review.showSpaces')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={view.ignoreSpace}
          onCheckedChange={(ignoreSpace) => {
            setReviewView({ ignoreSpace })
            const { review, selectReviewFile } = useApp.getState()
            if (review?.path) {
              void selectReviewFile(review.path)
            }
          }}
        >
          {t('review.ignoreSpaces')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={view.fold}
          onCheckedChange={(fold) => setReviewView({ fold })}
        >
          {t('review.fold')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={view.agents}
          onCheckedChange={(agents) => setReviewView({ agents })}
        >
          {t('review.markAgents')}
        </DropdownMenuCheckboxItem>
        {comments.length > 0 && (
          <>
            <DropdownMenuSeparator />
            {comments.some((c) => !c.sent) && (
              <DropdownMenuItem onSelect={() => void copy()}>{t('review.copy')}</DropdownMenuItem>
            )}
            <DropdownMenuItem className="text-red-text" onSelect={() => discardComments(target)}>
              {t('review.discard')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
