/**
 * Settings → Code and terminal: the code editor used to open a project outside the app, and how
 * Nexum's own file editor behaves (Phase 4 §6.3.6), kept on this device.
 */
import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { setEditorPref } from '../../../lib/editor'
import { setEditorPrefs, useEditorPrefs } from '../../../lib/editor-prefs'
import { useApp } from '../../../stores/app'
import { useSettings } from '../../../stores/settings'
import { SettingRow } from '../rows'
import { useEditor } from '../../sidebar/OpenInEditor'

/** One on/off choice of the file editor. */
export function EditorSwitch({ id }: { id: 'autosave' | 'wordWrap' | 'vim' | 'blame' }) {
  const { t } = useTranslation()
  const prefs = useEditorPrefs()
  return (
    <SettingRow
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
  )
}

/** The code editor "Open in…" uses. */
export function OpenFilesIn() {
  const { t } = useTranslation()
  const { editors, current, loaded } = useEditor()
  return (
    <SettingRow
      id="editor"
      title={t('settings.editor.title')}
      description={t('settings.editor.body')}
    >
      {current ? (
        <Select value={current.id} onValueChange={setEditorPref}>
          <SelectTrigger size="sm" aria-label={t('settings.editor.title')}>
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
  )
}

/** Format when saving is each project's own: this leads to the project's page. */
export function FormatRow() {
  const { t } = useTranslation()
  const projects = useApp((s) => s.projects)
  return (
    <SettingRow
      id="format"
      title={t('settings.editor.format')}
      description={t('settings.editor.formatHint')}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="sm" variant="outline" disabled={projects.length === 0}>
            {t('settings.editor.formatPick')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {projects.map((p) => (
            <DropdownMenuItem key={p.id} onSelect={() => useSettings.getState().showProject(p.id)}>
              {p.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingRow>
  )
}
