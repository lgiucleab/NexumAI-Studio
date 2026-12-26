/**
 * In place of the composer for a session made on another device: the chat
 * is read-only here, and "Continue here" starts a new local session whose
 * first message is a summary of this one, made by one run of the CLI.
 */
import { Button } from '@/components/ui/button'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../components/ui/select'
import type { Session } from '../../lib/api'
import { useApp } from '../../stores/app'

/** The read-only box with the account picker and "Continue here". */
export function ContinueHere({ session }: { session: Session }) {
  const { t } = useTranslation()
  const accounts = useApp((s) => s.accounts)
  const status = useApp((s) => s.status)
  const project = useApp((s) => s.projects.find((p) => p.id === session.projectId))
  const continuing = useApp((s) => s.continuing === session.id)
  const continueHere = useApp((s) => s.continueHere)
  const chooseFolder = useApp((s) => s.chooseFolder)
  // Only accounts signed in on this device can run the summary.
  const usable = accounts.filter((a) => {
    const st = status[a.id]
    return a.client === session.client && st !== undefined && st !== 'unknown' && st.signedIn
  })
  const [picked, setPicked] = useState<string | null>(null)
  const account = usable.find((a) => a.id === picked) ?? usable[0]
  const client = t(`clients.${session.client}`)

  return (
    <div className="mx-3.5 mb-3.5 flex flex-col gap-2.5 rounded-xl border border-input bg-background px-3.5 py-3">
      <p className="text-muted-foreground">{t('chat.remote.body')}</p>
      {usable.length === 0 ? (
        <p className="text-[13px] text-caution">{t('chat.remote.noAccount', { client })}</p>
      ) : (
        <>
          <div className="flex items-center gap-2.5">
            <span className="text-[13px] text-faint">{t('chat.remote.account')}</span>
            {account && <ClientBadge client={account.client} />}
            <Select value={account?.id} onValueChange={setPicked}>
              <SelectTrigger size="sm" aria-label={t('chat.remote.account')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {usable.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {project?.path ? (
              <Button
                type="button"
                size="sm"
                className="ml-auto"
                disabled={continuing || !account}
                onClick={() => account && void continueHere(session.id, account.id)}
              >
                {t(continuing ? 'chat.remote.continuing' : 'chat.remote.continue')}
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="ml-auto"
                onClick={() => void chooseFolder(session.projectId)}
              >
                {t('chat.remote.chooseFolderFirst')}
              </Button>
            )}
          </div>
          {account && (
            <p className="text-[13px] text-faint">
              {t('chat.remote.usage', { client, account: account.name })}
            </p>
          )}
        </>
      )}
    </div>
  )
}
