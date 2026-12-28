/**
 * The details card at a chat's top right: its branch, its changes, Commit, its pull request, the
 * editor and its workers. The ⓘ in the chat's header opens and closes it, and that is kept
 * (lib/chat-prefs). A chat narrower than 900px has no room for it: there its header has "Changes 3"
 * and the workers have their card above the message box instead (`beside`).
 */
import {
  CodeIcon,
  CircleCheckIcon,
  CopyIcon,
  FileDiffIcon,
  GitBranchIcon,
  GitPullRequestIcon
} from 'lucide-react'
import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitStatus, Session } from '../../lib/api'
import { useChatPrefs } from '../../lib/chat-prefs'
import { cn } from '../../lib/cn'
import { copyText } from '../../lib/toast'
import { hostOfTarget, targetKey, useApp } from '../../stores/app'
import { useTargetCounts } from '../changes/counts'
import { focusCommit } from '../scm/CommitBox'
import { usePrs } from '../scm/prs'
import { useEditor } from '../sidebar/OpenInEditor'
import { CrewRows } from '../teams/CrewCard'

/** Signs before the line counts: punctuation, not translatable strings. */
const PLUS = '+'
const MINUS = '−'

/** The chat's git state; null while it is read, without git, and in another device's chat. */
export function useChatGit(session: Session | undefined): GitStatus | null {
  const git = useApp((s) =>
    session && !session.originDevice ? s.git[targetKey({ sessionId: session.id })] : null
  )
  return git && git !== 'loading' ? git : null
}

/** The classes of what the card replaces: hidden while the card shows. */
export function useBeside(session: Session | undefined): string {
  const open = useChatPrefs((s) => s.details)
  return useChatGit(session) && open ? '@[900px]/chat:hidden' : ''
}

/** One line of the card. */
function Row({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn(
        'flex min-h-8 w-full items-center gap-2.5 rounded-md px-2 text-left hover:bg-accent [&_svg]:size-3.5 [&_svg]:flex-none [&_svg]:text-muted-foreground',
        className
      )}
      {...props}
    />
  )
}

/** The card; nothing without git. */
export function DetailsCard({ session }: { session: Session }) {
  const { t } = useTranslation()
  const target = { sessionId: session.id }
  const git = useChatGit(session)
  const counts = useTargetCounts(target)
  const branch = git?.branch
  const pr = usePrs((s) => (branch ? s.byProject[session.projectId]?.[branch] : undefined))
  const { current, open } = useEditor()
  // An editor of this computer can't open a host's folder.
  const there = useApp((s) => hostOfTarget(s, target))
  const showChanges = useApp((s) => s.showChanges)
  if (!git) {
    return null
  }
  return (
    <aside
      aria-label={t('chat.details.title')}
      className="absolute top-3 right-3.5 z-10 hidden max-h-[60vh] w-[250px] overflow-y-auto rounded-[12px] border border-border bg-popover p-1.5 text-[13px] text-popover-foreground shadow-md @[900px]/chat:block"
    >
      {branch && (
        <Row title={t('chat.details.copyBranch')} onClick={() => void copyText(branch)}>
          <GitBranchIcon aria-hidden />
          <span className="min-w-0 flex-1 truncate font-mono">{branch}</span>
          <CopyIcon aria-hidden />
        </Row>
      )}
      <Row onClick={showChanges}>
        <FileDiffIcon aria-hidden />
        <span className="flex-1">{t('scm.filesChanged', { count: git.files.length })}</span>
        {counts && counts.added + counts.removed > 0 && (
          <span className="font-mono text-[12px]">
            <span className="text-green">{PLUS + counts.added}</span>{' '}
            <span className="text-red">{MINUS + counts.removed}</span>
          </span>
        )}
      </Row>
      {git.files.length > 0 && (
        <Row
          onClick={() => {
            showChanges()
            focusCommit()
          }}
        >
          <CircleCheckIcon aria-hidden />
          {t('chat.details.commit')}
        </Row>
      )}
      {pr && (
        <Row onClick={() => useApp.getState().showPr(target, pr.number)}>
          <GitPullRequestIcon aria-hidden />
          <span className="flex-1 truncate">{t('chat.details.pr', { n: pr.number })}</span>
          <span
            className={cn(
              'text-[12px] text-muted-foreground',
              pr.checks === 'passing' && 'text-green',
              pr.checks === 'failing' && 'text-red'
            )}
          >
            {t(`scm.pr.checks.${pr.checks}`)}
          </span>
        </Row>
      )}
      {current && !there && (
        <Row onClick={() => void open(target)}>
          <CodeIcon aria-hidden />
          {t('sidebar.openIn', { name: current.name })}
        </Row>
      )}
      <CrewRows session={session} className="mt-1.5 border-t border-border px-1 pt-1.5" />
    </aside>
  )
}
