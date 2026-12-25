/**
 * The sidebar's "Set up this device" notice (spec 3.8): non-blocking, dismissible, in the frame of
 * Orca's sidebar banner (LocalGitToolchainScanBanner), teal since nothing failed. It checks again
 * when the window gets focus back, as Orca's does, so it leaves once every account is set.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { useApp } from '../../stores/app'
import { needsSetup, showNotice, useSetup } from '../../stores/setup'

/** The notice, or nothing when no account needs anything or it was dismissed. */
export function SetupNotice() {
  const { t } = useTranslation()
  // Before the first project, the first run's own screens ask for the same.
  const started = useApp((s) => s.projects.length > 0)
  const shown = useSetup(showNotice) && started
  const count = useSetup((s) => s.rows.filter((r) => needsSetup([r])).length)
  useEffect(() => {
    if (!shown) {
      return
    }
    // People install a CLI in their own terminal: re-check when they come back.
    const onFocus = () => void useSetup.getState().load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [shown])
  if (!shown) {
    return null
  }
  return (
    <section
      aria-labelledby="setup-notice"
      className="mx-2 mt-2 shrink-0 rounded-md border border-attention/45 bg-accent/40 p-2.5"
    >
      <div className="flex items-start gap-2">
        <Download aria-hidden="true" className="mt-px size-3.5 shrink-0 text-attention" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <p id="setup-notice" className="text-xs leading-snug font-semibold">
            {t('setup.title')}
          </p>
          <p className="text-xs leading-snug text-muted-foreground">
            {t('setup.notice', { count })}
          </p>
          <div className="flex items-center gap-1.5 pt-0.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => useSetup.getState().show()}
            >
              {t('setup.setUp')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => useSetup.getState().dismiss()}
            >
              {t('setup.dismiss')}
            </Button>
          </div>
        </div>
      </div>
    </section>
  )
}
