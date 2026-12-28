/** Settings → About → Diagnostics: the app's last problems, and a report to copy. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import * as api from '../../../lib/api'
import { copyText, toastError } from '../../../lib/toast'
import { problemText, report, REPO } from '../../diagnostics/report'
import { SettingRow } from '../rows'

/** The section; the log is read when it opens and again for each report. */
export function DiagnosticsSection() {
  const { t, i18n } = useTranslation()
  const [found, setFound] = useState<api.Diagnostics | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    api.diagnostics().then(setFound, () => {})
  }, [])
  const problems = found?.problems ?? []
  /** Copies the report as things are now. */
  const copy = () =>
    api
      .diagnostics()
      .then((now) => copyText(report(now)))
      .catch((e: api.ApiError) => toastError(e))
  const time = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <section data-setting="diagnostics" aria-label={t('diagnostics.title')}>
      <h3 className="mt-4 text-sm font-semibold">{t('diagnostics.title')}</h3>
      <p className="mt-0.5 text-settings-detail text-muted-foreground">{t('diagnostics.hint')}</p>
      <div className="mt-2 rounded-lg border border-border px-3">
        <SettingRow
          title={t('diagnostics.last')}
          description={
            problems.length ? t('diagnostics.count', { n: problems.length }) : t('diagnostics.none')
          }
        >
          {problems.length > 0 && (
            <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
              {t(open ? 'diagnostics.hide' : 'diagnostics.show')}
            </Button>
          )}
        </SettingRow>
        {open && (
          <ul className="mb-3 max-h-52 overflow-auto rounded-md border border-border bg-background px-3 py-2 text-[13px]">
            {problems
              .slice(-50)
              .toReversed()
              .map((line) => {
                const at = line.slice(0, line.indexOf(' '))
                return (
                  <li key={line} className="flex flex-wrap gap-x-3 py-0.5">
                    <time dateTime={at} className="flex-none text-muted-foreground">
                      {time.format(new Date(at))}
                    </time>
                    <span className="min-w-0 break-words">
                      {problemText(line.slice(at.length + 1))}
                    </span>
                  </li>
                )
              })}
          </ul>
        )}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void copy()}>
          {t('diagnostics.copy')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void api.logsOpen().catch((e: api.ApiError) => toastError(e))}
        >
          {t('diagnostics.folder')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => void api.openLink(`${REPO}/issues/new`)}>
          {t('profileMenu.reportProblem')}
        </Button>
      </div>
    </section>
  )
}
