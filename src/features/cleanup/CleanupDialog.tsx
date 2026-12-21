/**
 * "Clean up worktrees" (Phase 4 §6.1.7): the worktrees of a project, or of all, with why each
 * could go and the disk it takes. Removing one archives its chat; one with changes that exist
 * nowhere else is never picked by "Select all" and asks again.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import * as api from '../../lib/api'
import type { ApiError, Worktree } from '../../lib/api'
import { cn } from '../../lib/cn'
import { daysAgo, fileSize } from '../../lib/format'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { useCleanup } from '../../stores/cleanup'
import { TAGS, allOn, tagOf, type Tag } from './tags'

/** The dialog for `projectId` (null = every project). */
export function CleanupDialog({ projectId }: { projectId: string | null }) {
  const { t } = useTranslation()
  const projects = useApp((s) => s.projects)
  const close = useCleanup((s) => s.close)
  const [list, setList] = useState<Worktree[] | null>(null)
  const [idleDays, setIdleDays] = useState(30)
  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [filter, setFilter] = useState<Tag | 'all'>('all')
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    let open = true
    /** Lists the worktrees, then measures them one by one (big folders take a while). */
    const load = async () => {
      const { rules } = await api.cleanupGet()
      const found = await api.cleanupScan(projectId, allOn(rules))
      if (!open) {
        return
      }
      setIdleDays(rules.inactiveDays)
      setList(found)
      for (const w of found) {
        const size = await api.cleanupSize(w.sessionId).catch(() => null)
        if (!open) {
          return
        }
        if (size !== null) {
          setSizes((s) => ({ ...s, [w.sessionId]: size }))
        }
      }
    }
    load().catch((e: ApiError) => {
      setList([])
      toastError(e)
    })
    return () => void (open = false)
  }, [projectId])

  const all = (list ?? []).map((w) => ({ w, tag: tagOf(w, idleDays) }))
  const nameOf = (id: string) => projects.find((p) => p.id === id)?.name ?? ''
  const q = query.trim().toLowerCase()
  const shown = all.filter(
    ({ w, tag }) =>
      (filter === 'all' || tag === filter) &&
      `${w.title} ${nameOf(w.projectId)}`.toLowerCase().includes(q)
  )
  const safe = shown.filter(({ w, tag }) => !w.inUse && tag !== 'changed').map((x) => x.w.sessionId)
  const chosen = all.filter(({ w }) => picked.includes(w.sessionId)).map((x) => x.w)
  const losing = chosen.filter((w) => w.changes > 0)
  const frees = chosen.reduce((n, w) => n + (sizes[w.sessionId] ?? 0), 0)
  const allPicked = safe.length > 0 && safe.every((id) => picked.includes(id))
  /** Removes the picked ones; the toast says how it went. */
  const remove = () => {
    if (losing.length > 0 && !asking) {
      setAsking(true)
      return
    }
    close()
    void useCleanup.getState().remove(chosen)
  }
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent aria-describedby={undefined} className="w-[640px] max-w-[94vw]">
        <DialogTitle>{t('cleanup.title')}</DialogTitle>
        {asking ? (
          <div role="alert" className="flex flex-col gap-2 text-[14px]">
            <p>{t('cleanup.loseTitle')}</p>
            <ul className="max-h-60 list-disc overflow-auto pl-5">
              {losing.map((w) => (
                <li key={w.sessionId}>
                  {w.title}
                  <span className="ml-2 text-caution">
                    {t('cleanup.tag.changes', { n: w.changes })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', ...TAGS] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={cn(
                    'flex items-center gap-1.5 rounded-full border border-input px-2.5 py-1 text-[13px] text-muted-foreground hover:text-foreground',
                    filter === f && 'bg-default text-foreground'
                  )}
                >
                  {t(`cleanup.filter.${f}`)}
                  <span className="font-mono text-[12px] text-faint">
                    {f === 'all' ? all.length : all.filter((x) => x.tag === f).length}
                  </span>
                </button>
              ))}
            </div>
            <Input
              aria-label={t('cleanup.search')}
              placeholder={t('cleanup.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <label className="flex items-center gap-2.5 px-2 text-[13px] text-muted-foreground">
              <Checkbox
                checked={allPicked}
                disabled={safe.length === 0}
                onCheckedChange={() =>
                  setPicked(
                    allPicked
                      ? picked.filter((id) => !safe.includes(id))
                      : [...new Set([...picked, ...safe])]
                  )
                }
              />
              {t('cleanup.selectAll')}
            </label>
            <ul
              aria-label={t('cleanup.title')}
              aria-busy={list === null}
              className="flex max-h-[45vh] min-h-24 flex-col overflow-auto rounded-lg border border-border"
            >
              {list !== null && shown.length === 0 && (
                <li className="p-4 text-[14px] text-muted-foreground">{t('cleanup.none')}</li>
              )}
              {shown.map(({ w, tag }) => (
                <Row
                  key={w.sessionId}
                  worktree={w}
                  tag={tag}
                  project={nameOf(w.projectId)}
                  size={sizes[w.sessionId]}
                  picked={picked.includes(w.sessionId)}
                  onPick={(on) =>
                    setPicked(
                      on ? [...picked, w.sessionId] : picked.filter((id) => id !== w.sessionId)
                    )
                  }
                />
              ))}
            </ul>
            <p className="text-[13px] text-faint">{t('cleanup.archives')}</p>
          </>
        )}
        <div className="flex items-center gap-2">
          <span className="mr-auto text-[13px] text-muted-foreground">
            {t('cleanup.selected', { n: chosen.length })}
            {frees > 0 && ` · ${t('cleanup.frees', { size: fileSize(frees) })}`}
          </span>
          <Button variant="ghost" size="sm" onClick={() => (asking ? setAsking(false) : close())}>
            {t('common.cancel')}
          </Button>
          <Button variant="destructive" size="sm" disabled={chosen.length === 0} onClick={remove}>
            {asking ? t('cleanup.loseConfirm') : t('cleanup.remove', { n: chosen.length })}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** One worktree: its chat, project and age, why it could go, and its size. */
function Row(p: {
  worktree: Worktree
  tag: Tag | null
  project: string
  size?: number
  picked: boolean
  onPick: (on: boolean) => void
}) {
  const { t } = useTranslation()
  const { worktree: w, tag } = p
  const reason = w.inUse
    ? t('cleanup.tag.inUse')
    : tag === 'changed'
      ? t('cleanup.tag.changes', { n: w.changes })
      : tag
        ? t(`cleanup.filter.${tag}`)
        : w.unpushed > 0 && t('cleanup.tag.unpushed', { n: w.unpushed })
  return (
    <li className="border-b border-border last:border-b-0">
      <label className="flex items-center gap-2.5 px-2 py-2 hover:bg-default/60">
        <Checkbox
          aria-label={w.title}
          checked={p.picked}
          disabled={w.inUse}
          onCheckedChange={(on) => p.onPick(on === true)}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px]">{w.title}</span>
          <span className="block truncate text-[12.5px] text-faint">
            {[p.project, daysAgo(w.activeAt)].join(' · ')}
          </span>
        </span>
        {reason && (
          <span
            className={cn(
              'flex-none rounded-full border border-input px-2 py-0.5 text-[12px] text-muted-foreground',
              tag === 'changed' && 'border-caution/50 text-caution'
            )}
          >
            {reason}
          </span>
        )}
        <span className="w-16 flex-none text-right font-mono text-[12px] text-faint">
          {p.size !== undefined && fileSize(p.size)}
        </span>
      </label>
    </li>
  )
}
