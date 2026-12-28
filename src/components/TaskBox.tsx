/** The box of a Markdown checklist's line, with the name GitHub's boxes lack. */
import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'

/** The box, as react-markdown makes it: it only shows whether the line is done. */
export function TaskBox({ checked }: ComponentProps<'input'>) {
  const { t } = useTranslation()
  return (
    <input
      type="checkbox"
      disabled
      checked={!!checked}
      readOnly
      aria-label={t(checked ? 'markdown.done' : 'markdown.open')}
    />
  )
}
