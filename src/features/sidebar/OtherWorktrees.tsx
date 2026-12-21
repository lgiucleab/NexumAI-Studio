/**
 * A project's worktrees made by other tools (Phase 4 §6.1.9): a row for each one shown, which
 * starts a chat there, and "Hidden worktrees: 3 ›", whose dialog shows or hides them.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRightIcon, CircleDashedIcon, FolderGit2Icon } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import { useApp } from '../../stores/app'
import { isShown, SOURCES, useOthers } from '../../stores/others'

const ROW =
  'mx-2 my-px flex w-[calc(100%-16px)] items-center gap-2 rounded-[7px] px-2 py-1 text-left hover:bg-default/60'

/** The rows; nothing for a project without such worktrees. */
export function OtherWorktrees({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const others = useOthers()
  const [open, setOpen] = useState(false)
  // Read again whenever the project's git counts are: tools add and remove them all the time.
  const counts = useApp((s) => s.counts[projectId])
  const { load } = others
  useEffect(() => void load(projectId), [load, projectId, counts])
  const list = others.lists[projectId] ?? []
  if (list.length === 0 && !open) {
    return null
  }
  const shown = list.filter((w) => isShown(others, w))
  const hidden = list.length - shown.length
  return (
    <>
      {shown.map((w) => (
        <button
          key={w.path}
          type="button"
          title={w.path}
          aria-label={t('otherWorktrees.start', { name: w.name })}
          onClick={() => void useApp.getState().newChatAt(projectId, w)}
          className={ROW}
        >
          <FolderGit2Icon aria-hidden className="size-3.5 flex-none text-faint" />
          <span className="min-w-0">
            <span className="block truncate">{w.name}</span>
            <span className="block truncate font-mono text-[12px] text-faint">
              {[w.branch, t(`otherWorktrees.source.${w.source}`)].filter(Boolean).join(' · ')}
            </span>
          </span>
        </button>
      ))}
      {list.length > 0 && (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className={`${ROW} text-[12.5px] text-faint`}
        >
          <CircleDashedIcon aria-hidden className="size-3.5 flex-none" />
          <span className="truncate">
            {hidden > 0 ? t('otherWorktrees.hidden', { n: hidden }) : t('otherWorktrees.manage')}
          </span>
          <ChevronRightIcon aria-hidden className="ml-auto size-3.5 flex-none" />
        </button>
      )}
      {open && <OthersDialog projectId={projectId} onClose={() => setOpen(false)} />}
    </>
  )
}

/** "Other worktrees in demo-app": all of them by tool, each with Show or Hide. */
function OthersDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { t } = useTranslation()
  const others = useOthers()
  const project = useApp((s) => s.projects.find((p) => p.id === projectId)?.name)
  const list = others.lists[projectId] ?? []
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{t('otherWorktrees.title', { project })}</DialogTitle>
        <p className="text-[13px] text-muted-foreground">{t('otherWorktrees.hint')}</p>
        <div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto">
          {SOURCES.map((source) => {
            const from = list.filter((w) => w.source === source)
            const name = t(`otherWorktrees.source.${source}`)
            return (
              from.length > 0 && (
                <section key={source} aria-label={name}>
                  <h3 className="text-[12.5px] text-faint">{name}</h3>
                  <ul>
                    {from.map((w) => {
                      const on = isShown(others, w)
                      const action = on ? t('otherWorktrees.hide') : t('otherWorktrees.show')
                      return (
                        <li key={w.path} className="flex items-center gap-3 py-1.5">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px]">{w.name}</span>
                            <span
                              title={w.path}
                              className="block truncate font-mono text-[12px] text-muted-foreground"
                            >
                              {w.place}
                            </span>
                          </span>
                          <Button
                            size="sm"
                            variant="secondary"
                            aria-label={`${action}: ${w.name}`}
                            onClick={() => others.show(w.path, !on)}
                          >
                            {action}
                          </Button>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}
