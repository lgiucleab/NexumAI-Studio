/**
 * Settings → Chat: what chats do while the agent works (lib/chat-prefs), and dictation. How the
 * chat looks is on the Appearance page.
 */
import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { IDLE_MINUTES, setChatPrefs, useChatPrefs } from '../../../lib/chat-prefs'
import { modelsOf, useModels, useStars } from '../../../stores/models'
import { useApp } from '../../../stores/app'
import { displayModel } from '../../chat/modelName'
import { MoreOptions, ROWS, Segmented, SettingRow } from '../rows'
import { ImportChats } from './ImportChats'
import { SpeechModels } from './SpeechModels'
import { StarredModels } from './StarredModels'

/** Picks the account and model that write titles and commits: each account's default and main models. */
function WriterSelect() {
  const { t } = useTranslation()
  const { writer } = useChatPrefs()
  const accounts = useApp((s) => s.accounts)
  const lists = useModels()
  const stars = useStars()
  const known = accounts.some((a) => a.id === writer?.accountId)
  return (
    <Select
      value={writer && known ? `${writer.accountId} ${writer.model ?? ''}` : 'own'}
      onValueChange={(v) => {
        const [accountId, model] = v.split(' ')
        setChatPrefs({ writer: v === 'own' ? null : { accountId, model: model || null } })
      }}
    >
      <SelectTrigger size="sm" aria-label={t('settings.chat.writer')} className="min-w-[160px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="own">{t('settings.chat.writerOwn')}</SelectItem>
        {accounts.map((a) => (
          <SelectGroup key={a.id}>
            <SelectLabel>{[t(`clients.${a.client}`), a.name].join(' · ')}</SelectLabel>
            {[null, ...modelsOf(a.client, lists[a.id], stars).main].map((m) => (
              <SelectItem key={m ?? ''} value={`${a.id} ${m ?? ''}`}>
                {[a.name, displayModel(m)].join(', ')}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}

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
        <SettingRow
          id="archiveOnMerge"
          title={t('settings.chat.archiveOnMerge')}
          description={t('settings.chat.archiveOnMergeDescription')}
        >
          <Switch
            aria-label={t('settings.chat.archiveOnMerge')}
            checked={prefs.archiveOnMerge}
            onCheckedChange={(archiveOnMerge) => setChatPrefs({ archiveOnMerge })}
          />
        </SettingRow>
        <SettingRow
          id="writeTitles"
          title={t('settings.chat.writeTitles')}
          description={t('settings.chat.writeTitlesDescription')}
        >
          <Switch
            aria-label={t('settings.chat.writeTitles')}
            checked={prefs.writeTitles}
            onCheckedChange={(writeTitles) => setChatPrefs({ writeTitles })}
          />
        </SettingRow>
        <SettingRow
          id="writer"
          title={t('settings.chat.writer')}
          description={t('settings.chat.writerDescription')}
        >
          <WriterSelect />
        </SettingRow>
        <StarredModels />
        <ImportChats />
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
