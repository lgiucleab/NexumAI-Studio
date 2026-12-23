/**
 * Settings → Chat: Orca's Chat UI group. Match terminal interface, contrast, font family (with the
 * installed fonts as suggestions and a live preview), text and code sizes, line height, width and
 * Reset; then what chats do while the agent works (lib/chat-prefs). All kept on this device (lib/chat-appearance).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { systemFonts } from '../../../lib/api'
import {
  CODE_FONT_SIZE,
  CONTRAST,
  FONT_SIZE,
  LINE_HEIGHT,
  resetChatAppearance,
  setChatAppearance,
  useChatAppearance,
  type ChatAppearance,
  type ChatWidth
} from '../../../lib/chat-appearance'
import { IDLE_MINUTES, setChatPrefs, useChatPrefs } from '../../../lib/chat-prefs'
import { useKeyText } from '../../../lib/keyboard/shortcuts'
import { ROWS, Segmented, SettingRow } from '../rows'
import { SpeechModels } from './SpeechModels'

/** The Chat section. */
export function ChatSection() {
  const { t } = useTranslation()
  const a = useChatAppearance()
  const matching = a.matchTerminal
  const set = (patch: Partial<ChatAppearance>) => setChatAppearance(patch)
  const held = t('settings.chat.terminalControlled')
  // An em dash stands for no keys.
  const increase = useKeyText('zoomIn') ?? '—'
  const decrease = useKeyText('zoomOut') ?? '—'
  const prefs = useChatPrefs()
  return (
    <div>
      <h3 className="text-settings-detail pt-1 font-medium tracking-wide text-muted-foreground uppercase">
        {t('settings.chat.behavior')}
      </h3>
      <div className={ROWS}>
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
      <h3 className="pt-6 text-settings-detail font-medium tracking-wide text-muted-foreground uppercase">
        {t('settings.chat.title')}
      </h3>
      <div className={ROWS}>
        <SettingRow
          id="matchTerminal"
          title={t('settings.chat.matchTerminal')}
          description={t('settings.chat.matchTerminalDescription')}
        >
          <Switch
            aria-label={t('settings.chat.matchTerminal')}
            checked={matching}
            onCheckedChange={(on) => set({ matchTerminal: on })}
          />
        </SettingRow>
        <SettingRow
          id="contrast"
          title={t('settings.chat.contrast')}
          description={matching ? held : t('settings.chat.contrastDescription')}
        >
          <ContrastSlider value={a.contrast} disabled={matching} />
        </SettingRow>
        <FontFamilyRow value={a.fontFamily} disabled={matching} />
        <SettingRow
          id="textSize"
          title={t('settings.chat.textSize')}
          description={
            matching ? held : t('settings.chat.textSizeDescription', { increase, decrease })
          }
        >
          <NumberField
            label={t('settings.chat.textSize')}
            value={a.fontSize}
            range={FONT_SIZE}
            disabled={matching}
            onChange={(fontSize) => set({ fontSize })}
          />
        </SettingRow>
        <SettingRow
          id="codeTextSize"
          title={t('settings.chat.codeTextSize')}
          description={matching ? held : t('settings.chat.codeTextSizeDescription')}
        >
          <NumberField
            label={t('settings.chat.codeTextSize')}
            value={a.codeFontSize}
            range={CODE_FONT_SIZE}
            disabled={matching}
            onChange={(codeFontSize) => set({ codeFontSize })}
          />
        </SettingRow>
        <SettingRow
          id="lineHeight"
          title={t('settings.chat.lineHeight')}
          description={t('settings.chat.lineHeightDescription')}
        >
          <NumberField
            label={t('settings.chat.lineHeight')}
            value={a.lineHeight}
            range={LINE_HEIGHT}
            step={0.1}
            onChange={(lineHeight) => set({ lineHeight })}
          />
        </SettingRow>
        <SettingRow
          id="width"
          title={t('settings.chat.width')}
          description={t('settings.chat.widthDescription')}
        >
          <Segmented
            label={t('settings.chat.width')}
            value={a.width}
            onChange={(width: ChatWidth) => set({ width })}
            options={(['comfortable', 'wide', 'full'] as ChatWidth[]).map((v) => ({
              value: v,
              label: t(`settings.chat.${v}`)
            }))}
          />
        </SettingRow>
        <SettingRow
          id="reset"
          title={t('settings.chat.resetTitle')}
          description={t('settings.chat.resetDescription')}
        >
          <Button variant="outline" size="sm" onClick={resetChatAppearance}>
            {t('settings.chat.reset')}
          </Button>
        </SettingRow>
      </div>
    </div>
  )
}

/** Orca's contrast slider: Softer … Sharper and the value, saved when the drag ends. */
function ContrastSlider({ value, disabled }: { value: number; disabled: boolean }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState({ saved: value, value })
  // A reset or another window's change moves the thumb too.
  if (draft.saved !== value) {
    setDraft({ saved: value, value })
  }
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span>{t('settings.chat.softer')}</span>
      <div className="w-40">
        <Slider
          disabled={disabled}
          min={CONTRAST.min}
          max={CONTRAST.max}
          step={1}
          value={[draft.value]}
          thumbLabels={[t('settings.chat.contrast')]}
          onValueChange={([v]) => setDraft({ saved: value, value: v })}
          onValueCommit={([v]) => setChatAppearance({ contrast: v })}
        />
      </div>
      <span>{t('settings.chat.sharper')}</span>
      <span className="w-8 text-right tabular-nums">{draft.value}</span>
    </div>
  )
}

/** A number box that saves on blur or Enter (the setter keeps it in range) and shows px for sizes. */
function NumberField(p: {
  label: string
  value: number
  range: { min: number; max: number }
  step?: number
  disabled?: boolean
  onChange: (v: number) => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState(String(p.value))
  const [shown, setShown] = useState(p.value)
  if (shown !== p.value) {
    setShown(p.value)
    setText(String(p.value))
  }
  /** Saves a number; anything else goes back to the saved value. */
  const commit = () => {
    const n = Number(text)
    if (text.trim() === '' || !Number.isFinite(n)) {
      setText(String(p.value))
      return
    }
    p.onChange(n)
    // The saved value may be clamped: show it.
    setText(String(p.value))
    setShown(Number.NaN)
  }
  return (
    <div className="flex items-center gap-1.5">
      <Input
        type="number"
        aria-label={p.label}
        className="h-8 w-20 tabular-nums"
        min={p.range.min}
        max={p.range.max}
        step={p.step ?? 1}
        disabled={p.disabled}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      {p.step === undefined && (
        <span className="text-xs text-muted-foreground">{t('settings.chat.px')}</span>
      )}
    </div>
  )
}

/** The font family: a field suggesting the installed fonts, and a preview in the chosen font. */
function FontFamilyRow({ value, disabled }: { value: string; disabled: boolean }) {
  const { t } = useTranslation()
  const listId = useId()
  const [fonts, setFonts] = useState<string[]>([])
  const [text, setText] = useState(value)
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    setShown(value)
    setText(value)
  }
  useEffect(() => {
    let live = true
    void systemFonts()
      .then((f) => live && setFonts(f))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])
  const commit = () => setChatAppearance({ fontFamily: text })
  return (
    <div className="py-3.5">
      <SettingRow
        id="fontFamily"
        className="py-0"
        title={t('settings.chat.fontFamily')}
        description={
          disabled
            ? t('settings.chat.terminalControlled')
            : t('settings.chat.fontFamilyDescription')
        }
      >
        <Input
          role="combobox"
          aria-label={t('settings.chat.fontFamily')}
          aria-expanded={false}
          list={listId}
          className="h-8 w-56"
          placeholder={t('settings.chat.sameAsInterface')}
          disabled={disabled}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
        <datalist id={listId}>
          {fonts.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      </SettingRow>
      <div
        aria-label={t('settings.chat.previewLabel')}
        className="mt-2 rounded-lg border border-border px-3 py-2 text-muted-foreground"
        style={{
          fontFamily: 'var(--chat-font-family)',
          fontSize: 'var(--chat-font-size)',
          lineHeight: 'var(--chat-line-height)'
        }}
      >
        {t('settings.chat.preview')}
        <br />
        {t('settings.chat.previewLines')}
      </div>
    </div>
  )
}
