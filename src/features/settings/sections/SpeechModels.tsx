/**
 * Settings → Chat → Dictation: the speech models to download, use and delete. Nothing is fetched
 * until Download is pressed.
 */
import { Trash2 } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Tip } from '@/components/ui/tooltip'
import type { SpeechModel } from '../../../lib/api'
import { setChatPrefs } from '../../../lib/chat-prefs'
import { SPEECH_NAMES, useModelInUse, useSpeech } from '../../../stores/speech'
import { ROWS, SettingRow } from '../rows'

/** The Dictation group. */
export function SpeechModels() {
  const { t } = useTranslation()
  const models = useSpeech((s) => s.models)
  const inUse = useModelInUse()
  useEffect(() => void useSpeech.getState().load(), [])
  return (
    <div data-setting="dictation" className="pt-6">
      <h3 className="text-settings-detail font-medium tracking-wide text-muted-foreground uppercase">
        {t('speech.title')}
      </h3>
      <p className="mt-1 text-settings-detail text-muted-foreground">{t('speech.description')}</p>
      <div className={ROWS}>
        {models?.map((m) => (
          <ModelRow key={m.id} model={m} inUse={m.id === inUse} />
        ))}
      </div>
    </div>
  )
}

/** One model: its size, and what can be done with it. */
function ModelRow({ model, inUse }: { model: SpeechModel; inUse: boolean }) {
  const { t } = useTranslation()
  const { download, stop, remove } = useSpeech.getState()
  const got = useSpeech((s) => s.loading[model.id])
  const name = SPEECH_NAMES[model.id] ?? model.id
  const mb = (bytes: number) => Math.round(bytes / 1_000_000)
  const size =
    got === undefined
      ? t('speech.size', { mb: mb(model.bytes) })
      : t('speech.progress', { got: mb(got), mb: mb(model.bytes) })
  const about = [t(`speech.about.${model.id}`), size].join(' · ')
  return (
    <SettingRow title={name} description={about}>
      {got !== undefined ? (
        <>
          <Progress
            aria-label={name}
            value={Math.min(100, (got / model.bytes) * 100)}
            className="h-1.5 w-28"
          />
          <Button size="sm" variant="outline" onClick={() => void stop(model.id)}>
            {t('speech.stop')}
          </Button>
        </>
      ) : model.downloaded ? (
        <>
          {inUse ? (
            <Badge variant="secondary">{t('speech.inUse')}</Badge>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setChatPrefs({ speechModel: model.id })}
            >
              {t('speech.use')}
            </Button>
          )}
          <Tip label={t('speech.delete', { name })}>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('speech.delete', { name })}
              onClick={() => void remove(model.id)}
            >
              <Trash2 aria-hidden className="size-4" />
            </Button>
          </Tip>
        </>
      ) : (
        <Button
          size="sm"
          variant="outline"
          aria-label={t('speech.downloadNamed', { name })}
          onClick={() => void download(model.id)}
        >
          {t('speech.download')}
        </Button>
      )}
    </SettingRow>
  )
}
