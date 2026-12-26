/**
 * After the app closed by surprise: the whole report, and whether to open it as a GitHub issue,
 * which the user sends there. Asked once for each crash.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../components/ui/dialog'
import { crashTake, diagnostics, openLink, type ApiError } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { crashReport, REPO } from './report'

/** Set by "Don't ask again". */
const OFF_KEY = 'nexum.crashReports.off'

/** The question, while there is one. */
export function CrashQuestion() {
  const { t } = useTranslation()
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (localStorage.getItem(OFF_KEY)) {
      return
    }
    void (async () => {
      const crash = await crashTake()
      if (crash) {
        setText(crashReport((await diagnostics()).system, crash))
      }
    })().catch(() => {})
  }, [])
  if (text === null) {
    return null
  }
  const close = () => setText(null)
  /** Opens the filled-in issue in the browser. */
  const open = () => {
    const issue = new URLSearchParams({
      title: 'The app closed by surprise',
      body: `\`\`\`\n${text}\n\`\`\``
    })
    openLink(`${REPO}/issues/new?${issue}`).then(close, (e: ApiError) => toastError(e))
  }
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent aria-describedby={undefined} showCloseButton={false}>
        <DialogTitle>{t('diagnostics.crash')}</DialogTitle>
        <p className="text-[14px] text-muted-foreground">{t('diagnostics.askBody')}</p>
        <pre className="max-h-48 overflow-auto rounded-md border border-border bg-background px-3 py-2.5 font-mono text-[12px] whitespace-pre-wrap">
          {text}
        </pre>
        <DialogFooter>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              localStorage.setItem(OFF_KEY, 'yes')
              close()
            }}
          >
            {t('diagnostics.never')}
          </Button>
          <Button size="sm" variant="outline" onClick={close}>
            {t('ssh.notNow')}
          </Button>
          <Button size="sm" onClick={open}>
            {t('diagnostics.open')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
