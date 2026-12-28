/** Small pictures to pick one of: the interface's mode and its theme. */
import { XIcon } from 'lucide-react'
import { RadioGroup } from 'radix-ui'
import { useTranslation } from 'react-i18next'

/** One choice. */
export type Picture = {
  id: string
  name: string
  /** The CSS background that stands for it. */
  look: string
  /** Where it came from, on hover. */
  source?: string
  /** None for one that stays. */
  onRemove?: () => void
}

/** What a theme looks like: its background with a bar in its accent. */
export const themeLook = (background: string, accent: string) =>
  `linear-gradient(${accent}, ${accent}) 8px 8px / 22px 5px no-repeat, ${background}`

/** The pictures in a row. */
export function Pictures(p: {
  label: string
  value: string
  onChange: (id: string) => void
  items: Picture[]
}) {
  const { t } = useTranslation()
  return (
    <RadioGroup.Root
      aria-label={p.label}
      value={p.value}
      onValueChange={p.onChange}
      className="flex flex-wrap gap-2"
    >
      {p.items.map((item) => (
        <div key={item.id} className="relative">
          <RadioGroup.Item
            value={item.id}
            title={item.source}
            className="group w-[92px] rounded-lg text-left text-[12px] text-muted-foreground outline-none hover:text-foreground data-[state=checked]:text-foreground"
          >
            <i
              aria-hidden
              style={{ background: item.look, backgroundOrigin: 'border-box' }}
              className="mb-1 block h-12 rounded-lg border border-border ring-offset-2 ring-offset-background group-focus-visible:ring-2 group-focus-visible:ring-ring group-data-[state=checked]:border-theme-accent group-data-[state=checked]:ring-1 group-data-[state=checked]:ring-theme-accent"
            />
            <span className="block truncate px-0.5">{item.name}</span>
          </RadioGroup.Item>
          {item.onRemove && (
            <button
              type="button"
              aria-label={[t('settings.terminal.remove'), item.name].join(' ')}
              title={t('settings.terminal.remove')}
              onClick={item.onRemove}
              className="absolute top-1 right-1 grid size-5 place-items-center rounded bg-background text-muted-foreground hover:text-foreground"
            >
              <XIcon size={12} />
            </button>
          )}
        </div>
      ))}
    </RadioGroup.Root>
  )
}
