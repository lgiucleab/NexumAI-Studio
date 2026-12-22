/**
 * Settings → Projects → a project: its worktree hooks (Phase 4 §6.1.1, Orca's per-repo
 * setup and archive scripts). Shows the repo file's scripts (nexum.yaml or orca.yaml) and
 * whether they are approved, local scripts kept on this computer, when setup runs, whether
 * the agent waits for it, and where the commands come from. Below, the shared paths new
 * worktrees get from the main checkout (§6.1.2).
 */
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ChevronRightIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  CommandSource,
  HookKind,
  HookSettings,
  HooksView,
  SetupPolicy
} from '../../../lib/api'
import { toastError } from '../../../lib/toast'
import { useHooks } from '../../../stores/hooks'
import { useSettings } from '../../../stores/settings'
import { ROWS, Segmented, SettingRow } from '../rows'
import { ProjectCleanup } from '../../cleanup/ProjectCleanup'
import { FormatOnSave } from './FormatOnSave'
import { ProjectRepos } from './ProjectRepos'
import { SharedPaths } from './SharedPaths'

/** The repo file named in the texts when the project has none yet. */
const DEFAULT_FILE = 'nexum.yaml'

/** The section for the project Settings has open. */
export function ProjectSection() {
  const { t } = useTranslation()
  const projectId = useSettings((s) => s.projectId)
  const view = useHooks((s) => (projectId ? s.views[projectId] : undefined))
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (projectId) {
      setFailed(false)
      // A project without a folder on this device has nothing to read.
      useHooks
        .getState()
        .load(projectId)
        .catch(() => setFailed(true))
    }
  }, [projectId])
  if (!projectId || (!view && failed)) {
    return (
      <p className="text-settings-detail text-muted-foreground">{t('hooks.settings.noFolder')}</p>
    )
  }
  if (!view) {
    return null
  }
  return <Hooks projectId={projectId} view={view} />
}

/** The hooks UI, once the project's hooks are read. */
function Hooks({ projectId, view }: { projectId: string; view: HooksView }) {
  const { t } = useTranslation()
  const file = view.fileName ?? DEFAULT_FILE
  const s = view.settings
  const save = (p: Partial<HookSettings>) =>
    useHooks
      .getState()
      .save(projectId, { ...s, ...p })
      .catch(toastError)
  const wait = s.waitForSetup ?? view.file?.waitForSetup ?? false
  return (
    <>
      <h3 className="mt-2 text-sm font-medium">{t('hooks.settings.title')}</h3>
      <p className="text-settings-detail text-muted-foreground">
        {t('hooks.settings.intro', { file })}
      </p>
      {view.fileError && (
        <p role="alert" className="text-settings-detail text-destructive">
          {t('hooks.settings.fileError', { error: view.fileError })}
        </p>
      )}
      {!view.fileName && !view.fileError && (
        <p className="text-settings-detail text-muted-foreground">
          {t('hooks.settings.noFile', { file })}
        </p>
      )}
      {/* Keyed by the stored script: a save or reload shows what was stored. */}
      <ScriptCard
        key={`setup:${s.localSetup ?? ''}`}
        kind="setup"
        projectId={projectId}
        view={view}
        onSave={save}
      />
      <ScriptCard
        key={`archive:${s.localArchive ?? ''}`}
        kind="archive"
        projectId={projectId}
        view={view}
        onSave={save}
      />
      <div className={ROWS}>
        <SettingRow
          id="hooksWhen"
          title={t('hooks.settings.whenToRun')}
          description={t('hooks.settings.whenToRunHint')}
        >
          <Segmented<SetupPolicy>
            label={t('hooks.settings.whenToRun')}
            value={s.setupPolicy}
            options={[
              { value: 'ask', label: t('hooks.settings.policyAsk') },
              { value: 'run', label: t('hooks.settings.policyRun') },
              { value: 'skip', label: t('hooks.settings.policySkip') }
            ]}
            onChange={(setupPolicy) => void save({ setupPolicy })}
          />
        </SettingRow>
        <SettingRow id="hooksWait" title={t('hooks.settings.wait')}>
          <Switch
            aria-label={t('hooks.settings.wait')}
            checked={wait}
            onCheckedChange={(on) => void save({ waitForSetup: on })}
          />
        </SettingRow>
      </div>
      <Advanced file={file} source={s.source} onSave={save} />
      <Variables />
      <SharedPaths
        paths={s.sharedPaths}
        entries={view.entries}
        onChange={(sharedPaths) => void save({ sharedPaths })}
      />
      <FormatOnSave format={s.format} onSave={save} />
      <ProjectRepos projectId={projectId} chosen={s.repos} onSave={save} />
      <ProjectCleanup projectId={projectId} settings={s} onSave={save} />
    </>
  )
}

/** One script: the repo file's (with its approval) and the local one kept on this computer. */
function ScriptCard(p: {
  kind: HookKind
  projectId: string
  view: HooksView
  onSave: (s: Partial<HookSettings>) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const { kind, view } = p
  const fromFile = view.file?.[kind] ?? null
  const trusted = kind === 'setup' ? view.setupTrusted : view.archiveTrusted
  const hash = kind === 'setup' ? view.setupHash : view.archiveHash
  const field = kind === 'setup' ? 'localSetup' : 'localArchive'
  const stored = view.settings[field] ?? ''
  const [local, setLocal] = useState(stored)
  const [editing, setEditing] = useState(stored !== '')
  const label = t(`hooks.trust.${kind}Script`)
  return (
    <section
      role="group"
      aria-label={label}
      className="flex flex-col gap-2 rounded-lg border border-border bg-card px-3.5 py-3"
    >
      <div className="text-sm font-medium">{label}</div>
      {fromFile && (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="compactOutline" className="font-mono">
              {view.fileName}
            </Badge>
            {trusted ? (
              <Badge variant="compactMuted">{t('hooks.settings.approved')}</Badge>
            ) : (
              <>
                <Badge variant="compactOutline" className="border-caution/50 text-caution">
                  {t('hooks.settings.needsApproval')}
                </Badge>
                <Button
                  size="sm"
                  variant="secondary"
                  className="ml-auto"
                  onClick={() =>
                    void useHooks.getState().approve(p.projectId, hash, false).catch(toastError)
                  }
                >
                  {t('hooks.settings.approve')}
                </Button>
              </>
            )}
          </div>
          <pre className="max-h-40 overflow-auto rounded-md bg-muted/35 px-2.5 py-2 font-mono text-[12px] break-all whitespace-pre-wrap">
            {fromFile}
          </pre>
        </div>
      )}
      {editing ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <Badge variant="compactMuted">{t('hooks.settings.local')}</Badge>
            <span className="text-settings-detail text-muted-foreground">
              {t('hooks.settings.localHint')}
            </span>
          </div>
          <Textarea
            aria-label={`${label} (${t('hooks.settings.local')})`}
            value={local}
            onChange={(e) => setLocal(e.target.value)}
            spellCheck={false}
            className="min-h-20 font-mono text-[12px]"
          />
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setLocal('')
                setEditing(false)
                if (stored) {
                  void p.onSave({ [field]: null })
                }
              }}
            >
              {t('hooks.settings.removeLocal')}
            </Button>
            <Button
              size="sm"
              disabled={local === stored}
              onClick={() => void p.onSave({ [field]: local.trim() ? local : null })}
            >
              {t('hooks.settings.save')}
            </Button>
          </div>
        </div>
      ) : (
        <Button size="sm" variant="ghost" className="w-fit" onClick={() => setEditing(true)}>
          {t('hooks.settings.addLocal')}
        </Button>
      )}
    </section>
  )
}

/** Advanced: where the commands come from (Orca's command source). */
function Advanced(p: {
  file: string
  source: CommandSource | null
  onSave: (s: Partial<HookSettings>) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const options: { value: CommandSource; label: string; hint: string }[] = [
    { value: 'file', label: 'sourceFile', hint: 'sourceFileHint' },
    { value: 'local', label: 'sourceLocal', hint: 'sourceLocalHint' },
    { value: 'both', label: 'sourceBoth', hint: 'sourceBothHint' }
  ].map((o) => ({
    value: o.value as CommandSource,
    label: t(`hooks.settings.${o.label}`, { file: p.file }),
    hint: t(`hooks.settings.${o.hint}`, { file: p.file })
  }))
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="flex w-full items-center gap-1.5 py-2 text-left text-sm">
        <ChevronRightIcon
          aria-hidden
          size={14}
          className={open ? 'rotate-90 transition-transform' : 'transition-transform'}
        />
        {t('hooks.settings.advanced')}
        <span className="text-settings-detail text-muted-foreground">
          {t('hooks.settings.advancedHint', { file: p.file })}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <RadioGroup
          value={p.source ?? ''}
          onValueChange={(v) => void p.onSave({ source: v as CommandSource })}
          className="flex flex-col gap-2 pl-5"
        >
          {options.map((o) => (
            <label key={o.value} className="flex items-start gap-2 text-sm">
              <RadioGroupItem
                value={o.value}
                aria-label={`${o.label}. ${o.hint}`}
                className="mt-0.5"
              />
              <span>
                {o.label}
                <span className="block text-settings-detail text-muted-foreground">{o.hint}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** The variables a script can read. */
function Variables() {
  const { t } = useTranslation()
  const rows: [string, string][] = [
    ['NEXUM_ROOT_PATH', 'varRoot'],
    ['NEXUM_WORKTREE_PATH', 'varWorktree'],
    ['NEXUM_WORKSPACE_NAME', 'varName']
  ]
  return (
    <div className="mt-1 flex flex-col gap-1">
      <h3 className="text-sm font-medium">{t('hooks.settings.variables')}</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-settings-detail">
        {rows.map(([name, key]) => (
          <div key={name} className="contents">
            <dt className="font-mono text-foreground">{name}</dt>
            <dd className="text-muted-foreground">{t(`hooks.settings.${key}`)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
