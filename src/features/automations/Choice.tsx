/** A labelled select of the automation editor. */
import { useId } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../components/ui/select'

/** The select under its label; `label` is also its name for a screen reader. */
export function Choice({
  label,
  hideLabel = false,
  value,
  options,
  onChange
}: {
  label: string
  /** Only a screen reader gets the label: its place says what it is. */
  hideLabel?: boolean
  value: string
  options: { value: string; label: string; disabled?: boolean }[]
  onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <div className="min-w-0 flex-1">
      <span
        id={id}
        className={hideLabel ? 'sr-only' : 'mb-1 block text-[13px] text-muted-foreground'}
      >
        {label}
      </span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger size="sm" className="w-full" aria-labelledby={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
