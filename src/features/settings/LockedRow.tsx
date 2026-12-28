/** Something the organization switched off (B3): its name, who decided, and "Off" where its switch would be. */
import { useTranslation } from 'react-i18next'
import { usePolicyText } from '../../lib/policy'
import { SettingRow } from './rows'

/** The row; it has nothing to press. */
export function LockedRow({ title }: { title: string }) {
  const { t } = useTranslation()
  return (
    <SettingRow title={title} description={usePolicyText()}>
      <span className="text-sm text-muted-foreground">{t('policy.off')}</span>
    </SettingRow>
  )
}
