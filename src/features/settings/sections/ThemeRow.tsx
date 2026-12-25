/** One theme in a list to pick from: the terminals' colors and the app's both use it. */
import { XIcon } from 'lucide-react'
import { RadioGroup } from 'radix-ui'
import { useTranslation } from 'react-i18next'

/** xterm.js's own palette, for the colors a theme leaves out. */
export const FALLBACK = { red: '#cc0000', green: '#4e9a06', yellow: '#c4a000', blue: '#3465a4' }

/** Six of a theme's colors. */
export function Swatches({ colors }: { colors: Record<string, string> }) {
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
export function ThemeRow(p: {
  id: string
  name: string
  source: string
  colors: Record<string, string>
  used: boolean
  /** None for the app's own. */
  onRemove?: () => void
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
          <span className="flex-none rounded-full bg-success/10 px-2 py-0.5 text-[12px] text-success">
            {t('settings.terminal.inUse')}
          </span>
        )}
        <Swatches colors={p.colors} />
      </RadioGroup.Item>
      {p.onRemove ? (
        <button
          type="button"
          aria-label={t('settings.terminal.remove')}
          title={t('settings.terminal.remove')}
          onClick={p.onRemove}
          className="ml-1.5 grid size-6 place-items-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
        >
          <XIcon size={14} />
        </button>
      ) : (
        <span className="ml-1.5 w-6" />
      )}
    </div>
  )
}
