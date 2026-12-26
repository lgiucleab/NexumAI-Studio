/** Settings → Code and terminal (Phase 4 §6.1.7): the app's rules and what they removed. */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../components/ui/button'
import * as api from '../../../lib/api'
import type { CleanupView } from '../../../lib/api'
import i18n from '../../../i18n'
import { fileSize } from '../../../lib/format'
import { toastError } from '../../../lib/toast'
import { useCleanup } from '../../../stores/cleanup'
import { RulesForm } from '../../cleanup/RulesForm'
import { OtherSources } from './OtherSources'

/** When a run happened, in the app's language. */
const when = (at: number) =>
  new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(at)

/** The section. */
export function CleanupSection() {
  const { t } = useTranslation()
  const [view, setView] = useState<CleanupView | null>(null)
  const [running, setRunning] = useState(false)
  const load = useCallback(() => api.cleanupGet().then(setView).catch(toastError), [])
  useEffect(() => void load(), [load])
  if (!view) {
    return null
  }
  /** Runs the rules now and shows what went. */
  const run = async () => {
    setRunning(true)
    try {
      const removed = (await api.cleanupRun()).reduce((n, r) => n + r.removed, 0)
      toast.success(removed ? t('cleanup.removed', { n: removed }) : t('cleanup.nothing'))
      await load()
    } catch (e) {
      toastError(e as api.ApiError)
    } finally {
      setRunning(false)
    }
  }
  return (
    <>
      <RulesForm
        projectId={null}
        rules={view.rules}
        onSave={(rules) => api.cleanupSave(rules).then(load)}
      />
      <OtherSources />
      <h3 className="mt-2 text-sm font-medium">{t('cleanup.activity')}</h3>
      {view.log.length === 0 ? (
        <p className="text-settings-detail text-muted-foreground">{t('cleanup.noActivity')}</p>
      ) : (
        <ul className="flex max-h-60 flex-col divide-y divide-border overflow-auto">
          {view.log.map((r) => (
            <li key={`${r.at}:${r.rule}`} className="flex items-center gap-4 py-2 text-sm">
              <span className="min-w-0 flex-1">
                {t('cleanup.removed', { n: r.removed })}
                <span className="block text-settings-detail text-muted-foreground">
                  {[when(r.at), t(`cleanup.rule.${r.rule}`)].join(' · ')}
                </span>
              </span>
              <span className="text-settings-detail text-muted-foreground">
                {t('cleanup.freed', { size: fileSize(r.bytes) })}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex gap-2">
        <Button size="sm" variant="secondary" disabled={running} onClick={() => void run()}>
          {t('cleanup.runNow')}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => useCleanup.getState().open(null)}>
          {t('cleanup.open')}
        </Button>
      </div>
    </>
  )
}
