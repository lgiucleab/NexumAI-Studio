/** A personal detail: dots until clicked while "Hide personal details" is on. */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { usePrivacy } from '../lib/privacy'

/** Shows `children`; while hidden they are not in the page at all. */
export function Private({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const { hide, round } = usePrivacy()
  const [shown, setShown] = useState<number | null>(null)
  if (!hide || shown === round) {
    return children
  }
  return (
    <button
      type="button"
      aria-label={t('settings.privacy.reveal')}
      title={t('settings.privacy.reveal')}
      className="cursor-pointer rounded tracking-widest hover:text-foreground"
      onClick={(e) => {
        e.stopPropagation()
        setShown(round)
      }}
    >
      {'•'.repeat(8)}
    </button>
  )
}
