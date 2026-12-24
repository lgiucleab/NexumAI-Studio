/**
 * Shown instead of the window when the backend could not open its database: what failed in plain
 * words, the technical ones folded, and buttons to start again, copy them or get help.
 */
import { relaunch } from '@tauri-apps/plugin-process'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { openLink, type ApiError } from '../../lib/api'
import { copyText, toastError } from '../../lib/toast'

/** Where people ask for help and report bugs. */
const HELP = 'https://github.com/lgiucleab/NexumAI-Studio/issues'

/** The startup failure message. The backend opens its data once, so trying again starts the app anew. */
export function StartupError({ error }: { error: ApiError }) {
  const { t, i18n } = useTranslation()
  const key = i18n.exists(`errors.${error.code}`) ? `errors.${error.code}` : 'errors.unknown'
  const details = `${error.code}: ${error.message}`
  return (
    <main className="grid h-full place-items-center p-8">
      <div className="w-full max-w-md rounded-xl border border-input bg-surface p-5">
        <h1 className="mb-1 text-[20px] font-medium">{t('shell.startupFailed')}</h1>
        <p className="text-muted-foreground">{t(key)}</p>
        <details className="mt-3 text-[13px] text-muted-foreground">
          <summary className="cursor-pointer py-1">{t('shell.details')}</summary>
          <pre className="mt-1 rounded-md bg-code p-2.5 font-mono text-[12px] break-words whitespace-pre-wrap">
            {error.message}
          </pre>
        </details>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto"
            onClick={() => void copyText(details)}
          >
            {t('part.copy')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void openLink(HELP).catch(toastError)}>
            {t('shell.getHelp')}
          </Button>
          <Button size="sm" onClick={() => void relaunch().catch(toastError)}>
            {t('part.retry')}
          </Button>
        </div>
      </div>
    </main>
  )
}
