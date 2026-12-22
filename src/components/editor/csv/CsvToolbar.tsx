/** The CSV table's toolbar: its filter, its delimiter, and the menus for rows and columns. */
import { useTranslation } from 'react-i18next'
import { ChevronDownIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../ui/dropdown-menu'
import { Input } from '../../ui/input'
import { DELIMITERS, type Delimiter } from './csv'

/** The delimiters' names, by their text's key. */
const NAMES: Record<Delimiter, string> = {
  ',': 'comma',
  ';': 'semicolon',
  '\t': 'tab',
  '|': 'pipe'
}

/** One entry of a menu: its text's key under `csv.`, and whether it can't be used now. */
type Action = { key: string; off: boolean; run: () => void }

/** The toolbar; without `menus` the table is read-only. */
export function CsvToolbar({
  filter,
  onFilter,
  delimiter,
  onDelimiter,
  menus,
  status
}: {
  filter: string
  onFilter: (filter: string) => void
  delimiter: Delimiter
  onDelimiter: (delimiter: Delimiter) => void
  menus?: { row: Action[]; column: Action[] }
  status: string
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-2 py-1.5">
      <Input
        type="search"
        value={filter}
        aria-label={t('csv.filter')}
        placeholder={t('csv.filter')}
        onChange={(e) => onFilter(e.target.value)}
        className="h-7 w-[180px]"
      />
      <Menu
        label={t('csv.delimiter')}
        text={t(`csv.${NAMES[delimiter]}`)}
        items={DELIMITERS.map((d) => ({
          label: t(`csv.${NAMES[d]}`),
          run: () => onDelimiter(d)
        }))}
      />
      {menus &&
        (['row', 'column'] as const).map((which) => (
          <Menu
            key={which}
            text={t(`csv.${which}`)}
            items={menus[which].map((i) => ({ ...i, label: t(`csv.${i.key}`) }))}
          />
        ))}
      <span role="status" className="ml-auto text-[12px] text-faint">
        {status}
      </span>
    </div>
  )
}

/** A small menu of the toolbar. */
function Menu({
  label,
  text,
  items
}: {
  label?: string
  text: string
  items: { label: string; off?: boolean; run: () => void }[]
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label && `${label}: ${text}`}
        className="flex h-7 items-center gap-1 rounded-md border border-border bg-default px-2 hover:text-foreground"
      >
        {text}
        <ChevronDownIcon aria-hidden className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {items.map((i) => (
          <DropdownMenuItem key={i.label} disabled={i.off} onSelect={i.run}>
            {i.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
