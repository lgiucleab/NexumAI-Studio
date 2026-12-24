/**
 * One project in the sidebar: a collapsible heading with the folder's diff
 * counts and "+" for a new chat (right-click: open in editor, new chat, new team, new section,
 * remove), and the project's chats.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BrushCleaningIcon, FolderPlusIcon, Trash2Icon, UsersRoundIcon } from 'lucide-react'
import { Button } from '../../components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '../../components/ui/context-menu'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import { NameDialog } from './NameDialog'
import { loadEditors, OpenInEditorItem } from './OpenInEditor'
import { ChevronIcon, PlusIcon } from '../../components/icons'
import type { Project } from '../../lib/api'
import { Tip } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { useCleanup } from '../../stores/cleanup'
import { useProjectDrag } from './ProjectDrag'

/** Props: the project, whether its draft is selected, and its rows as children. */
type Props = {
  project: Project
  drafting: boolean
  onNewSession: () => void
  onNewTeam?: () => void
  children: ReactNode
}

/** The project heading and its rows. */
export function ProjectGroup({ project, drafting, onNewSession, onNewTeam, children }: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const chooseFolder = useApp((s) => s.chooseFolder)
  const [dialog, setDialog] = useState<'section' | 'remove' | null>(null)
  // Removing a project ends its chats, so not while one is replying.
  const running = useApp((s) => (s.sessions[project.id] ?? []).some((x) => x.status === 'running'))
  const repos = useApp((s) => s.repos[project.id]?.length ?? 0)
  // Warm the editor list so the right-click menu already has it when it opens.
  useEffect(() => void loadEditors(), [])
  // The header is the drag handle and drop target (Space lifts it).
  const drag = useProjectDrag(project)
  return (
    <section className={cn(drag.dragging && 'opacity-40')}>
      <ContextMenu>
        <div className="flex items-center pr-2.5">
          <ContextMenuTrigger asChild>
            <button
              {...drag.handle}
              type="button"
              data-project-header={project.name}
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              className="flex min-w-0 flex-1 items-center gap-1 py-1 pr-1.5 pl-3.5 text-left font-semibold"
              title={project.path ?? undefined}
            >
              <ChevronIcon className={cn('text-faint transition-transform', open && 'rotate-90')} />
              <span className="truncate">{project.name}</span>
              {repos > 0 && (
                <span className="ml-1 flex-none rounded-full border border-input px-1.5 text-[11.5px] font-normal text-muted-foreground">
                  {t('taskRepos.count', { n: repos })}
                </span>
              )}
              <Counts projectId={project.id} />
            </button>
          </ContextMenuTrigger>
          {/* No folder here, so no new chat until one is chosen. */}
          {project.path && (
            <Tip label={t('sidebar.newChatIn', { name: project.name })}>
              <button
                type="button"
                aria-label={t('sidebar.newChatIn', { name: project.name })}
                onClick={onNewSession}
                className={cn(
                  'grid size-6 flex-none place-items-center rounded-md text-muted-foreground hover:bg-default hover:text-foreground',
                  drafting && 'bg-default text-foreground'
                )}
              >
                <PlusIcon />
              </button>
            </Tip>
          )}
        </div>
        <ContextMenuContent>
          <OpenInEditorItem target={{ projectId: project.id }} />
          {project.path && (
            <ContextMenuItem onSelect={onNewSession}>
              <PlusIcon />
              {t('projectMenu.newSession')}
            </ContextMenuItem>
          )}
          {project.path && onNewTeam && (
            <ContextMenuItem onSelect={onNewTeam}>
              <UsersRoundIcon aria-hidden />
              {t('teams.add')}
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={() => setDialog('section')}>
            <FolderPlusIcon aria-hidden />
            {t('projectMenu.newSection')}
          </ContextMenuItem>
          {project.path && (
            <ContextMenuItem onSelect={() => useCleanup.getState().open(project.id)}>
              <BrushCleaningIcon aria-hidden />
              {t('cleanup.open')}
            </ContextMenuItem>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem
            disabled={running}
            title={running ? t('projectMenu.running') : undefined}
            className="text-destructive [&_svg]:text-destructive"
            onSelect={() => setDialog('remove')}
          >
            <Trash2Icon aria-hidden />
            {t('projectMenu.remove')}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {dialog === 'section' && (
        <NameDialog
          title={t('sectionMenu.title')}
          onSave={(name) => void useApp.getState().createSection(project.id, name)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'remove' && (
        <Dialog open onOpenChange={(o) => !o && setDialog(null)}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>{t('projectMenu.removeTitle', { name: project.name })}</DialogTitle>
            <p className="text-[14px] text-muted-foreground">{t('projectMenu.removeBody')}</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setDialog(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  setDialog(null)
                  void useApp.getState().removeProject(project.id)
                }}
              >
                {t('common.remove')}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {open && !project.path && (
        <p className="mt-0.5 mr-3.5 mb-1.5 ml-7 text-[13px] text-faint">
          {t('sidebar.notHere')}{' '}
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => void chooseFolder(project.id)}
          >
            {t('sidebar.chooseFolder')}
          </button>
        </p>
      )}
      {open && children}
    </section>
  )
}

/** `+A −R` against HEAD, "clean", or nothing (not a repository, or not read yet). */
function Counts({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const c = useApp((s) => s.counts[projectId])
  if (!c) {
    return null
  }
  if (c.added === 0 && c.removed === 0 && c.untracked === 0) {
    return <span className="ml-auto text-[12px] font-normal text-faint">{t('changes.clean')}</span>
  }
  return (
    <span
      className="ml-auto flex gap-1.5 font-mono text-[12px] font-normal"
      title={t('sidebar.untracked', { count: c.untracked })}
    >
      <span className="text-green">{t('sidebar.added', { count: c.added })}</span>
      <span className="text-red">{t('sidebar.removed', { count: c.removed })}</span>
    </span>
  )
}

/**
 * The "Settled N ›" row that folds a project's old sessions (or, with
 * `label`, its archived ones). Clicking it shows them; they stay open until
 * clicked again.
 */
export function SettledFold({ rows, label }: { rows: ReactNode[]; label?: string }) {
  const { t } = useTranslation()
  const [shown, setShown] = useState(false)
  if (rows.length === 0) {
    return null
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setShown(!shown)}
        aria-expanded={shown}
        className="mx-2 my-px flex w-[calc(100%-16px)] items-center rounded-[7px] px-2.5 py-1 text-left text-[12.5px] text-faint hover:bg-default/60"
      >
        {label ?? t('sidebar.settled', { count: rows.length })}
      </button>
      {shown && rows}
    </>
  )
}
