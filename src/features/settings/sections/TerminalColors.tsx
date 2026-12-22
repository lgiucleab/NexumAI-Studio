/**
 * The terminals' colors: which theme the dark and the light interface use, a preview, and importing
 * from Ghostty, Warp or a file. An import reads only when pressed and shows what it found first.
 */
import { XIcon } from 'lucide-react'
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
  removeTerminalTheme,
  terminalTheme,
  useTerminalColors
} from '../../../lib/terminal/colors'
import { currentTheme, xtermTheme, type Theme } from '../../../lib/theme'
import { toastError } from '../../../lib/toast'
import { Segmented, SettingRow } from '../rows'

/** xterm.js's own palette, for the colors a theme leaves out. */
const FALLBACK = { red: '#cc0000', green: '#4e9a06', yellow: '#c4a000', blue: '#3465a4' }

/** The Colors setting. */
export function TerminalColors() {
  const { t } = useTranslation()
  const [when, setWhen] = useState<Theme>(currentTheme)
  const { themes, ...used } = useTerminalColors()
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
          colors={xtermTheme(when)}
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

/** Six of a theme's colors. */
function Swatches({ colors }: { colors: Record<string, string> }) {
  const all: Record<string, string> = { ...FALLBACK, ...colors }
  return (
    <span aria-hidden className="flex flex-none gap-1">
      {['background', 'foreground', 'red', 'green', 'yellow', 'blue'].map((name) => (
        <i
          key={name}
          className="size-3.5 rounded-full border border-border"
          style={{ background: all[name] }}
        />
      ))}
    </span>
  )
}

/** One theme to use; an imported one can be removed. */
function ThemeRow(p: {
  id: string
  name: string
  source: string
  colors: Record<string, string>
  used: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center rounded-lg pr-1.5 hover:bg-accent has-data-[state=checked]:bg-default">
      <RadioGroup.Item
        value={p.id}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{p.name}</span>
          <span className="block text-settings-detail text-muted-foreground">{p.source}</span>
        </span>
        {p.used && (
          <span className="flex-none rounded-full bg-success/15 px-2 py-0.5 text-[11.5px] text-success">
            {t('settings.terminal.inUse')}
          </span>
        )}
        <Swatches colors={p.colors} />
      </RadioGroup.Item>
      {p.id ? (
        <button
          type="button"
          aria-label={t('settings.terminal.remove')}
          title={t('settings.terminal.remove')}
          onClick={() => removeTerminalTheme(p.id)}
          className="ml-1.5 rounded p-1 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
        >
          <XIcon size={14} />
        </button>
      ) : (
        <span className="ml-1.5 w-[22px]" />
      )}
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
      className="mt-2.5 overflow-hidden rounded-lg border border-border px-3 py-2.5 font-mono text-[12.5px]/[1.6]"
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
                  onCheckedChange={(on) => setLeft(on ? left.filter((x) => x !== i) : [...left, i])}
                />
                <span className="min-w-0 flex-1 truncate text-sm">{theme.name}</span>
                <Swatches colors={theme.colors} />
              </label>
            ))}
          </div>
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
              {t('settings.terminal.keep')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
