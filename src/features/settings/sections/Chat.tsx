/**
 * Settings → Chat: what chats do while the agent works (lib/chat-prefs), and dictation. How the
 * chat looks is on the Appearance page.
 */
import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { IDLE_MINUTES, setChatPrefs, useChatPrefs } from '../../../lib/chat-prefs'
import { MoreOptions, ROWS, Segmented, SettingRow } from '../rows'
import { SpeechModels } from './SpeechModels'

/** The Chat page. */
export function ChatSection() {
  const { t } = useTranslation()
  const prefs = useChatPrefs()
  return (
    <>
      <div className={ROWS}>
        <SettingRow
          id="toolDetail"
          title={t('settings.chat.toolDetail')}
          description={t('settings.chat.toolDetailDescription')}
        >
          <Segmented
            label={t('settings.chat.toolDetail')}
            value={prefs.toolDetail}
            onChange={(toolDetail) => setChatPrefs({ toolDetail })}
            options={[
              { value: 'hidden', label: t('settings.chat.toolDetail_hidden') },
              { value: 'folded', label: t('settings.chat.toolDetail_folded') },
              { value: 'open', label: t('settings.chat.toolDetail_open') }
            ]}
          />
        </SettingRow>
        <SettingRow
          id="queueFollowUps"
          title={t('settings.chat.queueFollowUps')}
          description={t('settings.chat.queueFollowUpsDescription')}
        >
          <Switch
            aria-label={t('settings.chat.queueFollowUps')}
            checked={prefs.queueFollowUps}
            onCheckedChange={(queueFollowUps) => setChatPrefs({ queueFollowUps })}
          />
        </SettingRow>
        <SettingRow
          id="continueAfterReset"
          title={t('settings.chat.continueAfterReset')}
          description={t('settings.chat.continueAfterResetDescription')}
        >
          <Switch
            aria-label={t('settings.chat.continueAfterReset')}
            checked={prefs.continueAfterReset}
            onCheckedChange={(continueAfterReset) => setChatPrefs({ continueAfterReset })}
          />
        </SettingRow>
        <SettingRow
          id="resumeAfterRestart"
          title={t('settings.chat.resumeAfterRestart')}
          description={t('settings.chat.resumeAfterRestartDescription')}
        >
          <Switch
            aria-label={t('settings.chat.resumeAfterRestart')}
            checked={prefs.resumeAfterRestart}
            onCheckedChange={(resumeAfterRestart) => setChatPrefs({ resumeAfterRestart })}
          />
        </SettingRow>
      </div>
      <SpeechModels />
      <MoreOptions>
        <SettingRow
          id="stopIdleAfter"
          title={t('settings.chat.stopIdleAfter')}
          description={t('settings.chat.stopIdleAfterDescription')}
        >
          <Select
            value={String(prefs.stopIdleAfter)}
            onValueChange={(v) => setChatPrefs({ stopIdleAfter: Number(v) })}
          >
            <SelectTrigger
              size="sm"
              aria-label={t('settings.chat.stopIdleAfter')}
              className="min-w-[160px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {IDLE_MINUTES.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {t('settings.chat.stopIdleMinutes', { n })}
                </SelectItem>
              ))}
              <SelectItem value="0">{t('settings.chat.stopIdleNever')}</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
      </MoreOptions>
    </>
  )
}
