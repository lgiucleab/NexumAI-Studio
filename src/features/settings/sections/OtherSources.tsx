/** Settings → Code and terminal: which tools' worktrees the sidebar shows by default (Phase 4 §6.1.9). */
import { useTranslation } from 'react-i18next'
import { Switch } from '../../../components/ui/switch'
import { SOURCES, useOthers } from '../../../stores/others'
import { ROWS, SettingRow } from '../rows'

/** A switch per tool. */
export function OtherSources() {
  const { t } = useTranslation()
  const { sources, showSource } = useOthers()
  return (
    <section role="group" aria-label={t('otherWorktrees.settings')}>
      <h3 className="mt-2 text-sm font-medium">{t('otherWorktrees.settings')}</h3>
      <p className="text-settings-detail text-muted-foreground">
        {t('otherWorktrees.settingsHint')}
      </p>
      <div className={ROWS}>
        {SOURCES.map((source) => {
          const name = t(`otherWorktrees.source.${source}`)
          return (
            <SettingRow key={source} title={name}>
              <Switch
                aria-label={name}
                checked={sources[source] ?? false}
                onCheckedChange={(on) => showSource(source, on)}
              />
            </SettingRow>
          )
        })}
      </div>
    </section>
  )
}
