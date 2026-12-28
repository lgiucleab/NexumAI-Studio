/** Settings → Chat → Dictation → My words: what dictation hears wrong, and what to write instead. */
import { Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { setChatPrefs, useChatPrefs, type SpokenWord } from '../../../lib/chat-prefs'

/** The list; a row counts once both its boxes are filled. */
export function SpeechWords() {
  const { t } = useTranslation()
  const words = useChatPrefs((s) => s.speechWords)
  const save = (speechWords: SpokenWord[]) => setChatPrefs({ speechWords })
  const change = (at: number, to: Partial<SpokenWord>) =>
    save(words.map((w, i) => (i === at ? { ...w, ...to } : w)))
  return (
    <div data-setting="speechWords" className="flex flex-col gap-2 py-3">
      <div>
        <div>{t('speech.words')}</div>
        <p className="text-settings-detail text-muted-foreground">{t('speech.wordsAbout')}</p>
      </div>
      {words.map((w, i) => (
        // The rows have no identity of their own, and only change at the end or by removal.
        <div key={i} className="flex items-center gap-2">
          <Input
            aria-label={t('speech.heard', { n: i + 1 })}
            placeholder={t('speech.heardHint')}
            value={w.heard}
            onChange={(e) => change(i, { heard: e.target.value })}
          />
          <Input
            aria-label={t('speech.write', { n: i + 1 })}
            placeholder={t('speech.writeHint')}
            value={w.write}
            onChange={(e) => change(i, { write: e.target.value })}
          />
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t('speech.removeWord', { n: i + 1 })}
            onClick={() => save(words.filter((_, at) => at !== i))}
          >
            <X aria-hidden />
          </Button>
        </div>
      ))}
      <Button
        size="sm"
        variant="ghost"
        className="self-start"
        onClick={() => save([...words, { heard: '', write: '' }])}
      >
        <Plus aria-hidden />
        {t('speech.addWord')}
      </Button>
    </div>
  )
}
