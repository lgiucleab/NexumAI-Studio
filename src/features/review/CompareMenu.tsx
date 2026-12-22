/** "Compare with": the last commit, where the branch started, or any branch, tag or commit. */
import { ChevronDownIcon, GitBranchIcon, GitCommitHorizontalIcon, TagIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '../../components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { CheckIcon } from '../../components/icons'
import * as api from '../../lib/api'
import type { ApiError, GitTarget, RefHit } from '../../lib/api'
import { cn } from '../../lib/cn'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'

const ICONS = { branch: GitBranchIcon, tag: TagIcon, commit: GitCommitHorizontalIcon }

/** How long typing rests before git is asked, in ms. */
const PAUSE = 150

/** The button and its list. */
export function CompareMenu({ target }: { target: GitTarget }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const compare = useApp((s) => s.review?.compare)
  const compareReview = useApp((s) => s.compareReview)
  const name = !compare ? t('review.uncommittedShort') : (compare.name ?? t('review.branchStart'))
  const pick = (to: Parameters<typeof compareReview>[0]) => {
    setOpen(false)
    void compareReview(to)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="max-w-72 min-w-0">
          <span className="truncate">{t('review.compareWith', { name })}</span>
          <ChevronDownIcon aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[340px] p-0">
        <Refs
          target={target}
          picked={!compare ? 'uncommitted' : compare.name === null ? 'start' : compare.base}
          onPick={pick}
        />
      </PopoverContent>
    </Popover>
  )
}

/** The choices: two fixed ones, then what the search finds. */
function Refs(p: {
  target: GitTarget
  picked: string
  onPick: (to: RefHit | 'start' | null) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<RefHit[]>()
  const target = useRef(p.target)
  target.current = p.target
  useEffect(() => {
    let gone = false
    const timer = setTimeout(
      () =>
        api
          .reviewRefs(target.current, query)
          .then((list) => gone || setHits(list))
          .catch((e: ApiError) => gone || toastError(e)),
      query ? PAUSE : 0
    )
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [query])
  const check = (id: string) => (
    <CheckIcon aria-hidden className={cn(p.picked !== id && 'invisible')} />
  )
  return (
    <Command shouldFilter={false}>
      <CommandInput placeholder={t('review.searchRefs')} value={query} onValueChange={setQuery} />
      <CommandList className="max-h-80">
        {!query && (
          <CommandGroup>
            <CommandItem value="uncommitted" onSelect={() => p.onPick(null)}>
              {check('uncommitted')}
              {t('review.uncommitted')}
            </CommandItem>
            <CommandItem value="start" onSelect={() => p.onPick('start')}>
              {check('start')}
              {t('review.branchStart')}
            </CommandItem>
          </CommandGroup>
        )}
        {hits && hits.length > 0 && (
          <CommandGroup>
            {hits.map((h) => {
              const Icon = ICONS[h.kind]
              return (
                <CommandItem key={h.full} value={h.full} onSelect={() => p.onPick(h)}>
                  {p.picked === h.full ? <CheckIcon aria-hidden /> : <Icon aria-hidden />}
                  <span className="flex-none font-mono text-[12.5px]">{h.name}</span>
                  <span className="truncate text-[12.5px] text-faint">{h.subject}</span>
                </CommandItem>
              )
            })}
          </CommandGroup>
        )}
        {hits?.length === 0 && query && (
          <p className="px-3 py-2 text-[13px] text-faint">{t('review.noRefs')}</p>
        )}
      </CommandList>
    </Command>
  )
}
