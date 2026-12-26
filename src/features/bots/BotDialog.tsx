/**
 * Adds a Telegram bot or changes one (Phase 4 §6.7.8): its name, its token (only when new), and
 * the project, account and permissions its chats start with. A bot that a server uses now is
 * only taken from it after a second, clear yes.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import * as api from '../../lib/api'
import { errorText } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { Choice } from '../automations/Choice'
import { AccountSelect, ModeSelect } from '../teams/pickers'

const LABEL = 'mb-1 block text-[13px] text-muted-foreground'
/** Who makes bots in Telegram. */
const BOT_FATHER = 'https://t.me/BotFather'

/** The dialog; `bot` is the one being changed, or null for a new one. */
export function BotDialog({
  bot,
  onClose
}: {
  bot: api.BotRow['bot'] | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const projects = useApp((s) => s.projects)
  const accounts = useApp((s) => s.accounts)
  const [setup, setSetup] = useState<api.BotSetup>(
    () =>
      bot?.setup ?? {
        name: '',
        projectId: useApp.getState().activeProject ?? projects[0]?.id ?? '',
        accountId: accounts[0]?.id ?? null,
        permissionMode: null
      }
  )
  const [token, setToken] = useState('')
  const [error, setError] = useState<api.ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const hint = useId()
  const change = (part: Partial<api.BotSetup>) => setSetup((s) => ({ ...s, ...part }))
  const account = accounts.find((a) => a.id === setup.accountId)
  const usedByServer = error?.code === 'bot.webhook'
  /** Saves it; a failure stays in the dialog with what was typed. */
  const save = async () => {
    setBusy(true)
    try {
      await (bot ? api.botsSave(bot.id, setup) : api.botsAdd(setup, token, usedByServer))
      onClose()
    } catch (e) {
      setError(e as api.ApiError)
      setBusy(false)
    }
  }
  const incomplete =
    busy || !setup.name.trim() || !setup.projectId || !account || (!bot && !token.trim())
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[480px]">
        <DialogTitle>{t(bot ? 'bots.edit' : 'bots.new')}</DialogTitle>
        <DialogDescription>{t('bots.about')}</DialogDescription>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <label>
            <span className={LABEL}>{t('bots.name')}</span>
            <Input value={setup.name} onChange={(e) => change({ name: e.target.value })} />
          </label>
          {!bot && (
            <div>
              <label>
                <span className={LABEL}>{t('bots.token')}</span>
                <Input
                  type="password"
                  autoComplete="off"
                  aria-describedby={hint}
                  value={token}
                  onChange={(e) => {
                    setToken(e.target.value)
                    // A yes for one bot is no yes for another.
                    setError(null)
                  }}
                />
              </label>
              <p id={hint} className="mt-1 text-[12px] text-faint">
                {t('bots.tokenHint')}
              </p>
              <Button
                type="button"
                variant="link"
                size="xs"
                className="px-0"
                onClick={() => void api.openLink(BOT_FATHER)}
              >
                {t('bots.botFather')}
              </Button>
            </div>
          )}
          <Choice
            label={t('automations.project')}
            value={setup.projectId}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(projectId) => change({ projectId })}
          />
          <div className="grid grid-cols-[1fr_170px] gap-2.5">
            <div>
              <span className={LABEL}>{t('automations.account')}</span>
              <AccountSelect
                label={t('automations.account')}
                accounts={accounts}
                value={account?.id ?? ''}
                onChange={(accountId) => change({ accountId, permissionMode: null })}
              />
            </div>
            <div>
              <span className={LABEL}>{t('chat.options.mode')}</span>
              <ModeSelect
                label={t('chat.options.mode')}
                client={account?.client ?? 'claude'}
                value={setup.permissionMode}
                onChange={(permissionMode) => change({ permissionMode })}
              />
            </div>
          </div>
          <p className="text-[12px] text-faint">{t('bots.seen')}</p>
          {error && (
            <p role="alert" className="text-[13px] text-red">
              {errorText(error)}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={incomplete}>
              {t(bot ? 'common.save' : usedByServer ? 'bots.takeOver' : 'bots.connect')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
