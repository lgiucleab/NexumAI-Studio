/**
 * The start screen around a new chat's message box (approved UI audit): the question above it,
 * and below it a terminal, a browser or another project, with one line about the folder.
 */
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { anotherActive, draftParts, draftWorktree, useApp } from '../../stores/app'

/** The question over the box; it and `StartMore` share the room left, so the box sits in the middle. */
export function StartTitle({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const project = useApp((s) => s.projects.find((p) => p.id === projectId))
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-[18px] pb-4 text-center">
      <h2 className="text-xl font-semibold text-balance">
        {project?.scratch
          ? t('chat.start.titleLoose')
          : t('chat.start.title', { project: project?.name ?? '' })}
      </h2>
    </div>
  )
}

/** What else can be opened, then the folder's line, if it needs one. */
export function StartMore({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const app = useApp.getState
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-4 overflow-hidden px-[18px] text-center">
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => app().openPanelItem('terminal')}>
          {t('chat.start.terminal')}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => app().openBrowser()}>
          {t('chat.start.browser')}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void app().addProject()}>
          {t('sidebar.addProject')}
        </Button>
      </div>
      <FolderNote projectId={projectId} />
    </div>
  )
}

/** The offer to set up git when the folder has none, or the warning that chats share its files. */
function FolderNote({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const note = useApp((s) =>
    draftParts(s.draft, projectId).choice?.at || s.projects.find((p) => p.id === projectId)?.scratch
      ? null
      : s.git[`p:${projectId}`] === null && !s.repos[projectId]?.length
        ? 'noGit'
        : !draftWorktree(s, projectId) && anotherActive(s, projectId)
          ? 'shared'
          : null
  )
  if (note === 'noGit') {
    return (
      <p className="text-[13px] text-muted-foreground">
        {t('changes.notRepo')}{' '}
        <Button
          variant="theme-accent-link"
          size="sm"
          className="h-6 px-1"
          onClick={() => void useApp.getState().initGit(projectId)}
        >
          {t('changes.init')}
        </Button>
      </p>
    )
  }
  return note && <p className="text-[13px] text-caution">{t('chat.sharedWarning')}</p>
}
