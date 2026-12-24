/** One automation: what it does and its runs, with Run now, Edit and Delete. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Ellipsis, Play } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs'
import * as api from '../../lib/api'
import { useApp } from '../../stores/app'
import { useAutomations } from '../../stores/automations'
import { duration } from '../chat/format'
import { modeKey } from '../chat/modes'
import { RailPage, RailPageHeader } from '../rail/RailPage'
import { AutomationDialog } from './AutomationDialog'
import { RunState } from './RunState'
import { dayAndTime, ruleOf, sayWhen } from './when'

/** The page of one automation. */
export function AutomationDetail({
  automation,
  onBack
}: {
  automation: api.Automation
  onBack: () => void
}) {
  const { t, i18n } = useTranslation()
  const run = useAutomations((s) => s.run)
  const version = useAutomations((s) => s.version)
  const [runs, setRuns] = useState<api.AutomationRun[]>([])
  const [dialog, setDialog] = useState<'edit' | 'remove' | null>(null)
  const { id, setup } = automation
  useEffect(() => {
    let current = true
    void api.automationsRuns(id).then(
      (list) => current && setRuns(list),
      () => {}
    )
    return () => {
      current = false
    }
  }, [id, version])
  const runNow = () => void run(() => api.automationsRun(id))
  return (
    <RailPage
      label={setup.name}
      header={
        <RailPageHeader
          title={setup.name}
          meta={
            <span title={ruleOf(setup.schedule)}>{sayWhen(setup.schedule, t, i18n.language)}</span>
          }
          actions={
            <>
              <Button variant="ghost" size="sm" onClick={onBack}>
                <ArrowLeft className="size-3.5" />
                {t('automations.back')}
              </Button>
              <Button size="sm" onClick={runNow}>
                <Play className="size-3.5" />
                {t('automations.runNow')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setDialog('edit')}>
                {t('automations.edit')}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={t('automations.more')}>
                    <Ellipsis className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem variant="destructive" onSelect={() => setDialog('remove')}>
                    {t('automations.remove')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />
      }
    >
      <Tabs defaultValue="runs" className="px-6 py-3">
        <TabsList>
          <TabsTrigger value="runs">{t('automations.runs')}</TabsTrigger>
          <TabsTrigger value="overview">{t('automations.overview')}</TabsTrigger>
        </TabsList>
        <TabsContent value="runs">
          {runs.length === 0 && (
            <p className="py-6 text-[13px] text-muted-foreground">{t('automations.noRuns')}</p>
          )}
          <ul>
            {runs.map((r) => (
              <RunRow key={r.id} run={r} onRunNow={runNow} />
            ))}
          </ul>
        </TabsContent>
        <TabsContent value="overview">
          <Overview automation={automation} />
        </TabsContent>
      </Tabs>
      {dialog === 'edit' && (
        <AutomationDialog automation={automation} onClose={() => setDialog(null)} />
      )}
      <Dialog open={dialog === 'remove'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent role="alertdialog" className="w-[420px]">
          <DialogTitle>{t('automations.removeTitle', { name: setup.name })}</DialogTitle>
          <DialogDescription>{t('automations.removeBody')}</DialogDescription>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDialog(null)}>
              {t('automations.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setDialog(null)
                void run(() => api.automationsRemove(id))
              }}
            >
              {t('automations.remove')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </RailPage>
  )
}

/** One run: when, how it went, and what to do about it. */
function RunRow({ run, onRunNow }: { run: api.AutomationRun; onRunNow: () => void }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const chat = run.sessionId
  const again = !chat && (run.status === 'failed' || run.status === 'missed')
  const took =
    run.endedAt && (run.status === 'done' || run.status === 'failed')
      ? duration(run.endedAt - run.dueAt)
      : null
  return (
    <li className="border-b border-border py-2 text-[13px]">
      <div className="flex min-h-7 items-center gap-3">
        <span className="w-40 flex-none">{dayAndTime(run.dueAt, i18n.language)}</span>
        <div className="min-w-0 flex-1">
          <RunState run={run} />
        </div>
        <span className="flex-none text-[12px] text-faint tabular-nums">{took}</span>
        {run.output && (
          <Button variant="ghost" size="xs" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t('automations.details')}
          </Button>
        )}
        {again && (
          <Button variant="outline" size="xs" onClick={onRunNow}>
            {t('automations.runAgain')}
          </Button>
        )}
        {chat && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => void useApp.getState().open({ kind: 'session', id: chat, view: 'chat' })}
          >
            {t('automations.openChat')}
          </Button>
        )}
      </div>
      {open && (
        <pre className="mt-1 max-h-60 overflow-auto rounded-md bg-default p-2 font-mono text-[12px] whitespace-pre-wrap">
          {run.output}
        </pre>
      )}
    </li>
  )
}

/** What the automation does, as saved. */
function Overview({ automation: { setup, nextRunAt } }: { automation: api.Automation }) {
  const { t, i18n } = useTranslation()
  const project = useApp((s) => s.projects.find((p) => p.id === setup.projectId)?.name)
  const account = useApp((s) => s.accounts.find((a) => a.id === setup.accountId))
  const rows: [string, string][] = [
    [
      t('automations.nextRun'),
      setup.enabled ? dayAndTime(nextRunAt, i18n.language) : t('automations.paused')
    ],
    [t('automations.project'), project ?? ''],
    [t('automations.where'), t(setup.worktree ? 'automations.newWorktree' : 'automations.folder')],
    [
      t('automations.account'),
      account
        ? t('teams.new.accountOption', {
            client: t(`clients.${account.client}`),
            name: account.name
          })
        : t('automations.reasons.no_account')
    ],
    [
      t('chat.options.mode'),
      account
        ? t(modeKey(setup.permissionMode, account.client), {
            defaultValue: setup.permissionMode ?? ''
          })
        : ''
    ]
  ]
  return (
    <div className="flex flex-col gap-4 py-2 text-[13px]">
      <p className="whitespace-pre-wrap">{setup.prompt}</p>
      {setup.precheck && (
        <div>
          <h3 className="mb-1 text-[12px] text-muted-foreground">{t('automations.precheck')}</h3>
          <pre className="overflow-auto rounded-md bg-default p-2 font-mono text-[12px]">
            {setup.precheck}
          </pre>
        </div>
      )}
      <dl className="grid grid-cols-[160px_1fr] gap-y-1.5">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground">{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
