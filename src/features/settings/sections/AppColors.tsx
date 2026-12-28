/**
 * Settings → Appearance → Theme (Phase 4 §6.7.4): the theme the dark and the light interface use,
 * adding one from a git repository or a folder, and the user's own in five colors. A theme only
 * brings colors.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { textSave, themeFileRead, type ApiError } from '../../../lib/api'
import { showAppThemes, useTheme } from '../../../lib/theme'
import { BUILT_IN, FIVE, fiveOf, OWN, weakest, type Five } from '../../../lib/themes/five'
import {
  mineId,
  pickAppTheme,
  removeAppTheme,
  setContrast,
  setMine,
  themeFile,
  usable,
  useAppThemes,
  useContrast,
  usedTheme
} from '../../../lib/themes/store'
import { toastError } from '../../../lib/toast'
import { SettingRow } from '../rows'
import { AddTheme } from './AddTheme'
import { Pictures, themeLook } from './Pictures'

/** The themes, the contrast and the user's own theme. */
export function AppColors() {
  const { t } = useTranslation()
  // The list is for the interface shown: Mode, above, switches it.
  const when = useTheme()
  const [adding, setAdding] = useState(false)
  const { themes, ...used } = useAppThemes()
  const contrast = useContrast()
  const own = OWN[when]
  return (
    <>
      <div className="pb-3.5">
        <SettingRow
          id="appColors"
          title={t('settings.themes.title')}
          description={t('settings.themes.description')}
        >
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            {t('settings.themes.add')}
          </Button>
        </SettingRow>
        <Pictures
          label={t('settings.themes.title')}
          value={used[when]}
          onChange={(id) => pickAppTheme(when, id)}
          items={[
            { id: '', name: t('app.title'), look: themeLook(own.panels, own.accent) },
            ...[...BUILT_IN, ...themes]
              .filter((theme) => theme.mode === when)
              .map((theme) => {
                const { panels, accent } = fiveOf(theme, when)
                return {
                  id: theme.id,
                  name: theme.id === mineId(when) ? t('settings.themes.mine') : theme.name,
                  look: themeLook(panels, accent),
                  source: theme.source || undefined,
                  onRemove: BUILT_IN.includes(theme) ? undefined : () => removeAppTheme(theme.id)
                }
              })
          ]}
        />
        {adding && <AddTheme onClose={() => setAdding(false)} />}
      </div>
      <SettingRow
        id="appContrast"
        title={t('settings.chat.contrast')}
        description={t('settings.themes.contrast')}
      >
        <Slider
          className="w-40"
          min={0}
          max={100}
          value={[contrast]}
          thumbLabels={[t('settings.chat.contrast')]}
          onValueChange={([v]) => setContrast(v!)}
        />
      </SettingRow>
      <MyTheme key={when} when={when} />
    </>
  )
}

/** The user's own theme: five colors that show at once, and its file. */
function MyTheme({ when }: { when: 'dark' | 'light' }) {
  const { t } = useTranslation()
  const state = useAppThemes()
  const file = useRef<HTMLInputElement>(null)
  // Colors nobody could read stay here: the app keeps the last ones that can be.
  const [unread, setUnread] = useState<Five | null>(null)
  const mine = state.themes.find((theme) => theme.id === mineId(when))
  const colors = unread ?? fiveOf(mine ?? usedTheme(state, when), when)

  /** Adds the themes of a picked file and shows them. */
  async function add(picked: File) {
    try {
      const themes = usable(await themeFileRead(picked.name, await picked.text()))
      if (themes.length === 0) {
        throw { code: 'themes.unreadable', message: '' } satisfies ApiError
      }
      showAppThemes(themes)
    } catch (e) {
      toastError(e as ApiError)
    }
  }

  return (
    <div className="pb-3.5">
      <SettingRow
        id="myTheme"
        title={t('settings.themes.mine')}
        description={t('settings.themes.mineHint')}
      >
        <div className="flex gap-1.5">
          <Button size="sm" variant="outline" onClick={() => file.current?.click()}>
            {t('settings.themes.import')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!mine}
            onClick={() =>
              mine && void textSave('my-theme.json', themeFile(mine)).catch(toastError)
            }
          >
            {t('settings.themes.export')}
          </Button>
          <input
            ref={file}
            type="file"
            hidden
            accept=".json,.jsonc"
            aria-label={t('settings.themes.import')}
            onChange={(e) => {
              const picked = e.target.files?.[0]
              e.target.value = ''
              if (picked) {
                void add(picked)
              }
            }}
          />
        </div>
      </SettingRow>
      <div className="flex flex-col gap-3 pb-1">
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {FIVE.map((name) => (
            <label key={name} className="flex items-center gap-2 text-[13px]">
              <input
                type="color"
                value={colors[name]}
                onChange={(e) => {
                  const next = { ...colors, [name]: e.target.value }
                  setUnread(setMine(when, t('settings.themes.mine'), next) ? null : next)
                }}
                className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5"
              />
              {t(`settings.themes.color.${name}`)}
            </label>
          ))}
        </div>
        {weakest(colors, 'text', 'quiet') < 4.5 && (
          <p role="status" className="text-[13px] text-warn-text">
            {t(unread ? 'settings.themes.tooWeak' : 'settings.themes.weak')}
          </p>
        )}
      </div>
    </div>
  )
}
