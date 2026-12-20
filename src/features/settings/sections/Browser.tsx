/**
 * Settings → Browser (spec step 2.22): which engine draws the browser panel's
 * pages. Shown only in builds that include Chromium (the section list hides it
 * otherwise).
 */
import { useTranslation } from 'react-i18next'
import { setBrowserEngine, useBrowserEnginePref } from '../../../lib/browserEngine'
import { ROWS, Segmented, SettingRow } from '../rows'

/** The Browser section. */
export function BrowserSection() {
  const { t } = useTranslation()
  const engine = useBrowserEnginePref()
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-muted-foreground">{t('settings.browser.body')}</p>
      <div className={ROWS}>
        <SettingRow
          id="engine"
          title={t('settings.browser.engine')}
          description={
            <>
              {t('settings.browser.engineBody')}
              {engine === 'chromium' && (
                <span className="mt-1 block text-warning">{t('settings.browser.beta')}</span>
              )}
            </>
          }
        >
          <Segmented
            label={t('settings.browser.engine')}
            value={engine}
            options={[
              { value: 'system', label: t('settings.browser.system') },
              { value: 'chromium', label: t('settings.browser.chromium') }
            ]}
            onChange={setBrowserEngine}
          />
        </SettingRow>
      </div>
    </div>
  )
}
