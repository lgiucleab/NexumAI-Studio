/**
 * "Files of this chat", folded at the end of the Changes tab: the folder and branch they are on,
 * the commits still to send or get, the git graph, and for a chat with its own copy what can be
 * done with it (WorktreeCard).
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRightIcon } from 'lucide-react'
import { Button } from '../../components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '../../components/ui/collapsible'
import type { GitStatus, Session } from '../../lib/api'
import { cn } from '../../lib/cn'
import { WorktreeCard } from './WorktreeCard'

/** The fold. */
export function FilesPlace({
  st,
  session,
  onGraph
}: {
  st: GitStatus
  /** None for the project's own folder. */
  session: Session | undefined
  onGraph: () => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const branch = st.branch ?? t('changes.detached')
  const own = !!session?.worktreePath && !!session.branch
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="mx-3 my-1.5 flex-none text-[13px] text-muted-foreground"
    >
      <CollapsibleTrigger className="flex h-7 items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring">
        <ChevronRightIcon
          aria-hidden
          className={cn('size-3.5 transition-transform', open && 'rotate-90')}
        />
        {session ? t('scm.place.title') : t('scm.place.projectTitle')}
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col items-start gap-1.5 pt-1">
        {own ? (
          <WorktreeCard sessionId={session.id} />
        ) : (
          <p>{session ? t('scm.place.chat', { branch }) : t('scm.place.project', { branch })}</p>
        )}
        {st.ahead > 0 && <p>{t('scm.reason.pushCount', { count: st.ahead })}</p>}
        {st.behind > 0 && <p>{t('scm.reason.pullCount', { count: st.behind })}</p>}
        <Button type="button" variant="outline" size="xs" onClick={onGraph}>
          {t('graph.title')}
        </Button>
      </CollapsibleContent>
    </Collapsible>
  )
}
