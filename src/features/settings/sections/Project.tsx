/**
 * Settings → Projects → a project: its name, how its new chats start and what ▶ runs. Under
 * "Advanced": the commands of its separate copies (Phase 4 §6.1.1, Orca's per-repo setup and
 * archive scripts: the repo file's, with its approval, and local ones kept on this computer), the
 * files copies get (§6.1.2), sharing both with the team, and clean up. Last, removing it.
 */
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'sonner'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hooksShare } from '../../../lib/api'
import type {
  ApiError,
  CommandSource,
  HookKind,
  HookSettings,
  HooksView,
  SetupPolicy
} from '../../../lib/api'
import { toastError } from '../../../lib/toast'
import { useApp } from '../../../stores/app'
import { useHooks } from '../../../stores/hooks'
import { useSettings } from '../../../stores/settings'
import { MoreOptions, Segmented, SettingRow } from '../rows'
import { ProjectCleanup } from '../../cleanup/ProjectCleanup'
import { RemoveProject } from '../../sidebar/RemoveProject'
import { FormatOnSave } from './FormatOnSave'
import { NewChatRows } from './ProjectBasics'
import { ProjectRepos } from './ProjectRepos'
import { SharedPaths } from './SharedPaths'

/** The repo file named in the texts when the project has none yet. */
const DEFAULT_FILE = 'nexum.yaml'

/** The section for the project Settings has open. */
export function ProjectSection() {
  const { t } = useTranslation()
  const projectId = useSettings((s) => s.projectId)
  const project = useApp((s) => s.projects.find((p) => p.id === projectId))
  const view = useHooks((s) => (projectId ? s.views[projectId] : undefined))
  const [failed, setFailed] = useState(false)
  const [removing, setRemoving] = useState(false)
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
  // Removing it ends its chats, so not while one is replying.
  const running = useApp((s) =>
    (s.sessions[projectId ?? ''] ?? []).some((x) => x.status === 'running')
  )
  return (
    <>
      {project && <NewChatRows project={project} />}
      {projectId && view ? (
        <Hooks projectId={projectId} view={view} />
      ) : (
        (failed || !projectId) && (
          <p className="text-settings-detail text-muted-foreground">
            {t('hooks.settings.noFolder')}
          </p>
        )
      )}
      {project && (
        <div className="mt-3 flex items-center gap-3 border-t border-border pt-3">
          <Button
            type="button"
            size="sm"
            variant="destructive-chip"
            disabled={running}
            onClick={() => setRemoving(true)}
          >
            {t('settings.project.remove')}
          </Button>
          {running && (
            <span className="text-[13px] text-muted-foreground">{t('projectMenu.running')}</span>
          )}
        </div>
      )}
      {project && removing && (
        <RemoveProject
          project={project}
          onClose={() => setRemoving(false)}
          onDone={() => useSettings.getState().show('general')}
        />
      )}
    </>
  )
}

/** The "Advanced" fold, once the project's hooks are read. */
function Hooks({ projectId, view }: { projectId: string; view: HooksView }) {
  const { t } = useTranslation()
  const file = view.fileName ?? DEFAULT_FILE
  const s = view.settings
  // A script that waits for approval, or a file that can't be read, is not left behind a fold.
  const [open] = useState(() => !!view.fileError || !view.setupTrusted || !view.archiveTrusted)
  const save = (p: Partial<HookSettings>) =>
    useHooks
      .getState()
      .save(projectId, { ...s, ...p })
      .catch(toastError)
  const wait = s.waitForSetup ?? view.file?.waitForSetup ?? false
  return (
    <MoreOptions title={t('settings.project.advanced')} open={open}>
      {view.fileError && (
        <p role="alert" className="py-2 text-settings-detail text-destructive">
          {t('hooks.settings.fileError', { error: view.fileError })}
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
      {(s.localSetup || view.file?.setup) && (
        <>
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
        </>
      )}
      <ScriptCard
        key={`archive:${s.localArchive ?? ''}`}
        kind="archive"
        projectId={projectId}
        view={view}
        onSave={save}
      />
      {view.fileName && <Source file={file} source={s.source} onSave={save} />}
      <SharedPaths
        paths={s.sharedPaths}
        entries={view.entries}
        onChange={(sharedPaths) => void save({ sharedPaths })}
      />
      <Share projectId={projectId} view={view} />
      <FormatOnSave format={s.format} onSave={save} />
      <ProjectRepos projectId={projectId} chosen={s.repos} onSave={save} />
      <ProjectCleanup projectId={projectId} settings={s} onSave={save} />
    </MoreOptions>
  )
}

/** "Share these settings with your team": writes them into the project, once. */
function Share({ projectId, view }: { projectId: string; view: HooksView }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const s = view.settings
  const nothing = !s.localSetup && !s.localArchive && s.sharedPaths.length === 0
  const share = async () => {
    setBusy(true)
    try {
      const files = await hooksShare(projectId)
      if (files.length > 0) {
        toast.success(t('settings.project.shared', { files: files.join(', ') }))
      }
      await useHooks.getState().load(projectId)
    } catch (e) {
      toastError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingRow
      id="hooksShare"
      title={t('settings.project.share')}
      description={
        view.fileName
          ? t('settings.project.shareThere', { file: view.fileName })
          : t('settings.project.shareHint', { file: DEFAULT_FILE })
      }
    >
      {!view.fileName && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={t('settings.project.share')}
          disabled={busy || nothing || !!view.fileError}
          onClick={() => void share()}
        >
          {t('settings.project.shareSave')}
        </Button>
      )}
    </SettingRow>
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
  const label = t(`settings.project.${kind}`)
  return (
    <section role="group" aria-label={label} className="flex flex-col gap-2 pb-2">
      <SettingRow title={label} description={t(`settings.project.${kind}Hint`)} className="py-1">
        {!editing && (
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
            {t('settings.project.addCommand')}
          </Button>
        )}
      </SettingRow>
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
      {editing && (
        <div className="flex flex-col gap-1.5">
          <p className="text-settings-detail text-muted-foreground">
            {t('hooks.settings.localHint')}
          </p>
          <Textarea
            aria-label={label}
            autoFocus={!stored}
            value={local}
            onChange={(e) => setLocal(e.target.value)}
            spellCheck={false}
            className="min-h-20 font-mono text-[12px]"
          />
          <Variables />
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
      )}
    </section>
  )
}

/** Which commands run when the project's file and this computer both have some. */
function Source(p: {
  file: string
  source: CommandSource | null
  onSave: (s: Partial<HookSettings>) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const options = [
    { value: 'file', label: 'sourceFile', hint: 'sourceFileHint' },
    { value: 'local', label: 'sourceLocal', hint: 'sourceLocalHint' },
    { value: 'both', label: 'sourceBoth', hint: 'sourceBothHint' }
  ].map((o) => ({
    value: o.value,
    label: t(`hooks.settings.${o.label}`, { file: p.file }),
    hint: t(`hooks.settings.${o.hint}`, { file: p.file })
  }))
  return (
    <div className="flex flex-col gap-2 py-3">
      <div className="text-sm">{t('hooks.settings.source')}</div>
      <RadioGroup
        aria-label={t('hooks.settings.source')}
        value={p.source ?? ''}
        onValueChange={(v) => void p.onSave({ source: v as CommandSource })}
        className="flex flex-col gap-2"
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
    </div>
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
      <p className="text-settings-detail text-muted-foreground">{t('hooks.settings.variables')}</p>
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
