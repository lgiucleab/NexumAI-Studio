/**
 * The automation editor (Phase 4 §6.7.1): what to do, when and in which project. Under "More
 * options": its name, the account, where it works, the check before it, its permissions, how late
 * it may run, and whether it also runs with the app closed. New ones may start from a template.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { Input } from '../../components/ui/input'
import { Switch } from '../../components/ui/switch'
import { Textarea } from '../../components/ui/textarea'
import * as api from '../../lib/api'
import { noRepo, useApp } from '../../stores/app'
import { useAutomations } from '../../stores/automations'
import { limitMode, modeAllowed } from '../../lib/policy'
import { modeKey, modes } from '../chat/modes'
import { MoreOptions } from '../settings/rows'
import { Choice } from './Choice'
import { GRACES, TEMPLATES } from './templates'
import { readWhen, writeWhen } from './when'
import { WhenFields } from './WhenFields'

/** Select value standing for the CLI's own mode (Radix Select forbids empty values). */
const DEFAULT_MODE = '__default'
const LABEL = 'mb-1 block text-[13px] text-muted-foreground'

/** The name of an automation without one of its own: how its task starts. */
const nameOf = (prompt: string) => prompt.trim().split('\n')[0].slice(0, 60)

/** The dialog; `automation` is the one being changed, or null for a new one. */
export function AutomationDialog({
  automation,
  onClose
}: {
  automation: api.Automation | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const projects = useApp((s) => s.projects)
  const accounts = useApp((s) => s.accounts)
  const run = useAutomations((s) => s.run)
  const [setup, setSetup] = useState<api.AutomationSetup>(
    () =>
      automation?.setup ?? {
        name: '',
        prompt: '',
        projectId: useApp.getState().activeProject ?? projects[0]?.id ?? '',
        accountId: accounts[0]?.id ?? null,
        permissionMode: null,
        worktree: true,
        precheck: null,
        schedule: TEMPLATES[0].schedule,
        enabled: true,
        whileClosed: false,
        graceMinutes: 720
      }
  )
  const [when, setWhen] = useState(() => readWhen(setup.schedule))
  const [next, setNext] = useState<number | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const closedHint = useId()
  const cannotBranch = useApp((s) => noRepo(s, setup.projectId))
  const change = (part: Partial<api.AutomationSetup>) => setSetup((s) => ({ ...s, ...part }))
  const account = accounts.find((a) => a.id === setup.accountId)
  const schedule = writeWhen(when)

  useEffect(() => {
    let current = true
    void api.automationsNext(schedule).then(
      (at) => current && setNext(at),
      () => current && setNext(undefined)
    )
    return () => {
      current = false
    }
  }, [schedule])

  const name = setup.name.trim() || nameOf(setup.prompt)
  const save = async (enabled: boolean) => {
    setBusy(true)
    const worktree = setup.worktree && !cannotBranch
    const saved = await run(() =>
      api.automationsSave(automation?.id ?? null, { ...setup, name, schedule, enabled, worktree })
    )
    setBusy(false)
    if (saved) {
      onClose()
    }
  }
  const incomplete = busy || !setup.prompt.trim() || !setup.projectId || !account || !next

  const mode = account ? limitMode(account.client, setup.permissionMode) : setup.permissionMode
  // A mode saved by another version stays pickable.
  const offered = account
    ? modes(account.client).filter((m) => modeAllowed(account.client, m))
    : [null]
  const shown = offered.includes(mode) ? offered : [...offered, mode]
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] w-[560px] overflow-y-auto">
        <div className="flex items-center justify-between pr-8">
          <DialogTitle>
            {automation
              ? t('automations.editTitle', { name: automation.setup.name })
              : t('automations.new')}
          </DialogTitle>
          {!automation && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="xs">
                  {t('automations.fromTemplate')}
                  <ChevronDown className="size-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {TEMPLATES.map((x) => (
                  <DropdownMenuItem
                    key={x.id}
                    onSelect={() => {
                      change({
                        name: t(`automations.templates.${x.id}.name`),
                        prompt: t(`automations.templates.${x.id}.prompt`),
                        graceMinutes: x.grace
                      })
                      setWhen(readWhen(x.schedule))
                    }}
                  >
                    {t(`automations.templates.${x.id}.name`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <DialogDescription>{t('automations.about')}</DialogDescription>
        <div className="flex flex-col gap-3">
          <label>
            <span className={LABEL}>{t('automations.ask')}</span>
            <Textarea
              rows={4}
              placeholder={t('automations.promptExample')}
              value={setup.prompt}
              onChange={(e) => change({ prompt: e.target.value })}
            />
          </label>
          <WhenFields when={when} next={next} onChange={setWhen} />
          <Choice
            label={t('automations.project')}
            value={setup.projectId}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(projectId) => change({ projectId })}
          />
          <MoreOptions open={!!automation || !account}>
            <div className="flex flex-col gap-3 pt-1">
              <label>
                <span className={LABEL}>{t('automations.name')}</span>
                <Input
                  value={setup.name}
                  placeholder={nameOf(setup.prompt)}
                  onChange={(e) => change({ name: e.target.value })}
                />
              </label>
              <Choice
                label={t('automations.account')}
                value={account?.id ?? ''}
                options={accounts.map((a) => ({
                  value: a.id,
                  label: t('teams.new.accountOption', {
                    client: t(`clients.${a.client}`),
                    name: a.name
                  })
                }))}
                onChange={(accountId) =>
                  change({
                    accountId,
                    permissionMode: modes(accounts.find((a) => a.id === accountId)!.client)[0]
                  })
                }
              />
              <Choice
                label={t('automations.where')}
                value={setup.worktree && !cannotBranch ? 'worktree' : 'folder'}
                options={[
                  {
                    value: 'worktree',
                    label: t('automations.newWorktree'),
                    disabled: cannotBranch
                  },
                  { value: 'folder', label: t('automations.folder') }
                ]}
                onChange={(v) => change({ worktree: v === 'worktree' })}
              />
              <label>
                <span className={LABEL}>{t('automations.precheck')}</span>
                <Textarea
                  rows={1}
                  spellCheck={false}
                  className="min-h-0 font-mono text-[13px]"
                  value={setup.precheck ?? ''}
                  onChange={(e) => change({ precheck: e.target.value || null })}
                />
                <span className="mt-1 block text-[12px] text-faint">
                  {t('automations.precheckHint')}
                </span>
              </label>
              <div className="flex gap-2.5">
                <Choice
                  label={t('chat.options.mode')}
                  value={mode ?? DEFAULT_MODE}
                  options={shown.map((m) => ({
                    value: m ?? DEFAULT_MODE,
                    label: account ? t(modeKey(m, account.client), { defaultValue: m ?? '' }) : ''
                  }))}
                  onChange={(m) => change({ permissionMode: m === DEFAULT_MODE ? null : m })}
                />
                <Choice
                  label={t('automations.late')}
                  value={String(setup.graceMinutes)}
                  options={GRACES.map((m) => ({
                    value: String(m),
                    label:
                      m < 60
                        ? t('automations.lateMinutes', { n: m })
                        : t('automations.lateHours', { n: m / 60 })
                  }))}
                  onChange={(m) => change({ graceMinutes: Number(m) })}
                />
              </div>
              <div>
                <label className="flex items-center gap-2 text-[13px]">
                  <Switch
                    aria-describedby={closedHint}
                    checked={setup.whileClosed}
                    onCheckedChange={(whileClosed) => change({ whileClosed })}
                  />
                  {t('automations.whileClosed')}
                </label>
                <p id={closedHint} className="mt-1 text-[12px] text-faint">
                  {t('automations.whileClosedHint')}
                </p>
              </div>
            </div>
          </MoreOptions>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('automations.cancel')}
          </Button>
          {!automation && (
            <Button variant="outline" disabled={incomplete} onClick={() => void save(false)}>
              {t('automations.savePaused')}
            </Button>
          )}
          <Button
            disabled={incomplete}
            onClick={() => void save(automation ? setup.enabled : true)}
          >
            {t(automation ? 'automations.save' : 'automations.create')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
