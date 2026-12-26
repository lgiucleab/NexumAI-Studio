/** The row under the bar where a custom screen size is typed. */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { screenSize, type ScreenSize } from './sizes'

/** Asks for a size, starting at `size`; `onDone` gets it, or null when given up. */
export function SizeRow(props: {
  size: ScreenSize | undefined
  onDone: (size: ScreenSize | null) => void
}) {
  const { size, onDone } = props
  const { t } = useTranslation()
  const [width, setWidth] = useState(String(size?.width ?? 1024))
  const [height, setHeight] = useState(String(size?.height ?? 768))
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => {
    first.current?.focus()
    first.current?.select()
  }, [])
  const typed = screenSize(width, height)

  /** One side's field. */
  const field = (
    label: string,
    value: string,
    set: (v: string) => void,
    ref?: React.Ref<HTMLInputElement>
  ) => (
    <label className="flex items-center gap-1.5">
      {label}
      <Input
        ref={ref}
        type="number"
        min={100}
        max={4000}
        value={value}
        onChange={(e) => set(e.target.value)}
        className="h-6 w-20 px-1.5 text-[13px]"
      />
    </label>
  )
  return (
    <form
      className="flex items-center gap-3 border-b border-border px-3 py-1 text-[13px] text-muted-foreground"
      onSubmit={(e) => {
        e.preventDefault()
        if (typed) {
          onDone(typed)
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onDone(null)
        }
      }}
    >
      {field(t('browser.size.width'), width, setWidth, first)}
      {field(t('browser.size.height'), height, setHeight)}
      <span className="flex-1" />
      <Button type="button" size="xs" variant="ghost" onClick={() => onDone(null)}>
        {t('common.cancel')}
      </Button>
      <Button variant="outline" type="submit" size="xs" disabled={!typed}>
        {t('browser.size.apply')}
      </Button>
    </form>
  )
}
