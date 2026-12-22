/** Review's ⋯ menu: how the diffs are drawn. */
import { EllipsisIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { useApp } from '../../stores/app'
import { setReviewView, useReviewView } from './view'

/** The button and its choices. */
export function ViewMenu() {
  const { t } = useTranslation()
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
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
