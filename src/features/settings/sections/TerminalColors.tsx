/**
 * The terminals' colors: which theme the dark and the light interface use, a preview, and importing
 * from Ghostty, Warp or a file. An import reads only when pressed and shows what it found first.
 */
import { RadioGroup } from 'radix-ui'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import {
  terminalThemesFind,
  terminalThemesRead,
  type ApiError,
  type TerminalTheme
} from '../../../lib/api'
import {
  addTerminalThemes,
  pickTerminalTheme,
  defaultTerminalTheme,
  removeTerminalTheme,
  terminalTheme,
  useTerminalColors
} from '../../../lib/terminal/colors'
import { currentTheme, type Theme } from '../../../lib/theme'
import { toastError } from '../../../lib/toast'
import { useAppThemes } from '../../../lib/themes/store'
import { Segmented, SettingRow } from '../rows'
import { FALLBACK, Swatches, ThemeRow } from './ThemeRow'

/** The Colors setting. */
export function TerminalColors() {
  const { t } = useTranslation()
  const [when, setWhen] = useState<Theme>(currentTheme)
  const { themes, ...used } = useTerminalColors()
  // The app's own theme gives the default its colors.
  useAppThemes()
  const [found, setFound] = useState<TerminalTheme[] | null>(null)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)

  /** Looks for themes and shows them, or that there are none. */
  async function look(find: () => Promise<TerminalTheme[]>) {
    setBusy(true)
    try {
      setFound(await find())
    } catch (e) {
      toastError(e as ApiError)
    }
    setBusy(false)
  }

  return (
    <div className="pb-3.5">
      <SettingRow
        id="terminalColors"
        title={t('settings.terminal.colors')}
        description={t('settings.terminal.colorsDescription')}
      >
        <Segmented
          label={t('settings.terminal.colorsFor')}
          value={when}
          options={[
            { value: 'dark', label: t('settings.terminal.dark') },
            { value: 'light', label: t('settings.terminal.light') }
          ]}
          onChange={setWhen}
        />
      </SettingRow>
      <RadioGroup.Root
        aria-label={t('settings.terminal.colors')}
        value={used[when]}
        onValueChange={(id) => pickTerminalTheme(when, id)}
        className="flex flex-col gap-0.5"
      >
        <ThemeRow
          id=""
          name={t('app.title')}
          source={t('settings.terminal.default')}
          colors={defaultTerminalTheme(when)}
          used={used[when] === ''}
        />
        {themes.map((theme) => (
          <ThemeRow
            key={theme.id}
            id={theme.id}
            name={theme.name}
            source={t(`settings.terminal.from.${theme.source}`)}
            colors={theme.colors}
            used={used[when] === theme.id}
            onRemove={() => removeTerminalTheme(theme.id)}
          />
        ))}
      </RadioGroup.Root>
      <Preview colors={terminalTheme(when)} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void look(() => terminalThemesFind('ghostty'))}
        >
          {t('settings.terminal.importGhostty')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void look(() => terminalThemesFind('warp'))}
        >
          {t('settings.terminal.importWarp')}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => file.current?.click()}>
          {t('settings.terminal.chooseFile')}
        </Button>
        <input
          ref={file}
          type="file"
          hidden
          onChange={(e) => {
            const picked = e.target.files?.[0]
            e.target.value = ''
            if (picked) {
              void look(async () => {
                // No theme is bigger; a file picked by mistake is not read whole.
                const text = await picked.slice(0, 256 * 1024).text()
                const theme = await terminalThemesRead(picked.name, text)
                return theme ? [theme] : []
              })
            }
          }}
        />
      </div>
      {found && <Found themes={found} onClose={() => setFound(null)} />}
    </div>
  )
}

/** A few lines of `git status` in the chosen colors: a program's output, not interface text. */
function Preview({ colors }: { colors: Record<string, string> }) {
  const all: Record<string, string> = { ...FALLBACK, ...colors }
  const lines: [string, string][] = [
    ['foreground', '~/demo-app $ git status'],
    ['green', '  new file:   src/limit.ts'],
    ['red', '  deleted:    src/old.ts']
  ]
  return (
    <pre
      aria-hidden
      className="mt-2.5 overflow-hidden rounded-lg border border-border px-3 py-2.5 font-mono text-[13px]/[1.6]"
      style={{ background: all.background }}
    >
      {lines.map(([color, line]) => (
        <span key={color} className="block" style={{ color: all[color] }}>
          {line}
        </span>
      ))}
    </pre>
  )
}

/** What an import found, to pick which themes to keep. */
function Found({ themes, onClose }: { themes: TerminalTheme[]; onClose: () => void }) {
  const { t } = useTranslation()
  const [left, setLeft] = useState<number[]>([])
  const kept = themes.filter((_, i) => !left.includes(i))
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[440px]" aria-describedby={undefined}>
        <DialogTitle>{t('settings.terminal.foundTitle')}</DialogTitle>
        {themes.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('settings.terminal.noneFound')}</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t('settings.terminal.foundBody')}</p>
            <div className="-mx-2 flex max-h-[50vh] flex-col overflow-y-auto">
              {themes.map((theme, i) => (
                <label
                  // Two files can carry the same name.
                  key={`${i}:${theme.name}`}
                  className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-accent"
                >
                  <Checkbox
                    aria-label={theme.name}
                    checked={!left.includes(i)}
                    onCheckedChange={(on) =>
                      setLeft(on ? left.filter((x) => x !== i) : [...left, i])
                    }
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">{theme.name}</span>
                  <Swatches colors={theme.colors} />
                </label>
              ))}
            </div>
          </>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t(themes.length === 0 ? 'settings.terminal.close' : 'settings.terminal.cancel')}
          </Button>
          {themes.length > 0 && (
            <Button
              disabled={kept.length === 0}
              onClick={() => {
                addTerminalThemes(kept)
                onClose()
              }}
            >
              {t('settings.terminal.addColors', { n: kept.length })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
