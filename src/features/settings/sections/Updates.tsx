/** Settings → General: whether Nexum updates by itself, after how many days, and a look now. */
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslation } from 'react-i18next'
import { usePolicy } from '../../../lib/policy'
import {
  UPDATE_MODES,
  setUpdatePrefs,
  useUpdateMode,
  useUpdatePrefs,
  WAITS
} from '../../updates/prefs'
import { setAgentUpdates, useAgentUpdates } from '../../updates/agentUpdates'
import { useUpdates } from '../../updates/store'
import { DATE } from '../../updates/UpdateBanner'
import { Segmented, SettingRow } from '../rows'

/** Whether new versions install by themselves, and one that is waiting. */
export function UpdateMode() {
  const { t, i18n } = useTranslation()
  const mode = useUpdateMode()
  const decided = usePolicy((p) => p.updates !== null)
  const { update, phase, until, skipWait } = useUpdates()
  return (
    <>
      <SettingRow
        id="updateMode"
        title={t('updates.mode.title')}
        description={
          <>
            {t(`updates.mode.${mode}Hint`)}
            {decided && <span className="mt-1 block text-warning">{t('policy.set')}</span>}
          </>
        }
      >
        <Segmented
          label={t('updates.mode.title')}
          value={mode}
          disabled={decided}
          options={UPDATE_MODES.map((value) => ({ value, label: t(`updates.mode.${value}`) }))}
          onChange={(m) => setUpdatePrefs({ mode: m })}
        />
      </SettingRow>
      {phase === 'held' && update && until && (
        <SettingRow
          title={t('updates.out', { version: update.version })}
          description={t('updates.waitsUntil', {
            date: new Date(until).toLocaleDateString(i18n.language, DATE)
          })}
        >
          <Button type="button" size="sm" variant="outline" onClick={skipWait}>
            {t('updates.skipWait')}
          </Button>
        </SettingRow>
      )}
    </>
  )
}

/** Whether Claude Code and Codex are kept current; an organization that holds updates back decides. */
export function UpdateAgents() {
  const { t } = useTranslation()
  const on = useAgentUpdates((s) => s.on)
  const held = usePolicy((p) => p.updates !== null && p.updates !== 'install')
  return (
    <SettingRow
      id="updateAgents"
      title={t('updates.agents.title')}
      description={
        <>
          {t('updates.agents.hint')}
          {held && <span className="mt-1 block text-warning">{t('policy.set')}</span>}
        </>
      }
    >
      <Switch
        aria-label={t('updates.agents.title')}
        checked={on && !held}
        disabled={held}
        onCheckedChange={setAgentUpdates}
      />
    </SettingRow>
  )
}

/** How many days a new version waits. */
export function UpdateWait() {
  const { t } = useTranslation()
  const wait = useUpdatePrefs((s) => s.wait)
  const { phase, checkNow } = useUpdates()
  const title = (n: number) => (n ? t('updates.wait.days', { n }) : t('updates.wait.none'))
  return (
    <SettingRow
      id="updateWait"
      title={t('updates.wait.title')}
      description={t('updates.wait.hint')}
    >
      <Select
        value={String(wait)}
        onValueChange={(v) => {
          setUpdatePrefs({ wait: Number(v) })
          // One that was found already waits longer, or no more.
          if (phase === 'held' || phase === 'found') {
            void checkNow(false)
          }
        }}
      >
        <SelectTrigger size="sm" aria-label={t('updates.wait.title')} className="min-w-[120px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {WAITS.map((n) => (
            <SelectItem key={n} value={String(n)}>
              {title(n)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingRow>
  )
}

/** Looks for a new version now; what it finds shows in the update banner. */
export function CheckUpdates() {
  const { t } = useTranslation()
  const checkNow = useUpdates((s) => s.checkNow)
  return (
    <SettingRow
      id="checkUpdates"
      title={t('updates.menu')}
      description={t('settings.updates.body')}
    >
      <Button type="button" size="sm" variant="outline" onClick={() => void checkNow(true)}>
        {t('updates.menu')}
      </Button>
    </SettingRow>
  )
}
