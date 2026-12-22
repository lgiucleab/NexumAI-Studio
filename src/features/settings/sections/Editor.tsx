/**
 * Settings → Editor, kept on this device: how the file editor behaves, and which installed code
 * editor "Open in…" uses.
 */
import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '../../../components/ui/switch'
import { setEditorPref } from '../../../lib/editor'
import { setEditorPrefs, useEditorPrefs } from '../../../lib/editor-prefs'
import { ROWS, SettingRow } from '../rows'
import { useEditor } from '../../sidebar/OpenInEditor'

/** The file editor's on/off choices, in order. */
const SWITCHES = ['autosave', 'wordWrap', 'vim', 'blame'] as const

/** The Editor section. */
export function EditorSection() {
  const { t } = useTranslation()
  const { editors, current, loaded } = useEditor()
  const prefs = useEditorPrefs()
  return (
    <div className={ROWS}>
      {SWITCHES.map((id) => (
        <SettingRow
          key={id}
          id={id}
          title={t(`settings.editor.${id}`)}
          description={t(`settings.editor.${id}Body`)}
        >
          <Switch
            aria-label={t(`settings.editor.${id}`)}
            checked={prefs[id]}
            onCheckedChange={(on) => setEditorPrefs({ [id]: on })}
          />
        </SettingRow>
      ))}
      <SettingRow
        id="editor"
        title={t('settings.sections.editor')}
        description={t('settings.editor.body')}
      >
        {current ? (
          <Select value={current.id} onValueChange={setEditorPref}>
            <SelectTrigger size="sm" aria-label={t('settings.sections.editor')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {editors.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : loaded ? (
          <p className="text-[14px] text-faint">{t('settings.editor.none')}</p>
        ) : null}
      </SettingRow>
    </div>
  )
}
