/** A project's worktree cleanup: the app's rules, none, or its own (Phase 4 §6.1.7). */
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import * as api from '../../lib/api'
import type { CleanupRules, HookSettings, ProjectCleanup as Mode } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { useCleanup } from '../../stores/cleanup'
import { Segmented, SettingRow } from '../settings/rows'
import { RulesForm } from './RulesForm'
import { useRuleChange } from './useRuleChange'

const MODES: Mode[] = ['follow', 'off', 'custom']

/** The part of a project's Settings page. */
export function ProjectCleanup(p: {
  projectId: string
  settings: HookSettings
  onSave: (s: Partial<HookSettings>) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const { projectId, settings } = p
  const { change, dialog } = useRuleChange(projectId)
  /** Switches whose rules count, asking first when that would remove something. */
  const pick = async (cleanup: Mode) => {
    const app = (await api.cleanupGet()).rules
    const inForce: Record<Mode, CleanupRules | null> = {
      follow: app,
      off: null,
      custom: settings.cleanupRules
    }
    await change(inForce[settings.cleanup], inForce[cleanup], () => p.onSave({ cleanup }))
  }
  return (
    <>
      <SettingRow
        title={t('settings.sections.cleanup')}
        description={t('cleanup.project.hint')}
        className="border-t border-border"
      >
        <Segmented<Mode>
          label={t('settings.sections.cleanup')}
          value={settings.cleanup}
          options={MODES.map((value) => ({ value, label: t(`cleanup.project.${value}`) }))}
          onChange={(m) => void pick(m).catch(toastError)}
        />
      </SettingRow>
      {settings.cleanup === 'custom' && (
        <RulesForm
          projectId={projectId}
          rules={settings.cleanupRules}
          onSave={(cleanupRules) => p.onSave({ cleanupRules })}
        />
      )}
      <Button
        size="sm"
        variant="secondary"
        className="w-fit"
        onClick={() => useCleanup.getState().open(projectId)}
      >
        {t('cleanup.open')}
      </Button>
      {dialog}
    </>
  )
}
