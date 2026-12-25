/** The first question: which agent to use. It is installed if it is missing, then signed in. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import { Button } from '../../components/ui/button'
import type { Account, ApiError, ClientKind } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { useSetup } from '../../stores/setup'
import { ACCOUNT_COLORS, AccountDialog } from '../accounts/AccountDialog'
import { DeviceRow } from '../accounts/SetupDevice'
import { SignInDialog } from '../accounts/SignInDialog'
import { CLIENT_ORDER } from '../chat/switchTargets'
import { Card, FirstScreen } from './Cards'

/** The agents with a card of their own; the others are behind "Another agent". */
const MAIN: ClientKind[] = ['claude', 'codex', 'gemini']
/** The two of the others that are named. */
const NAMED = 2

/** The question; `onSkip` goes on without an agent. */
export function ChooseAgent({ onSkip }: { onSkip: () => void }) {
  const { t } = useTranslation()
  const agents = useSetup((s) => s.agents)
  const accounts = useApp((s) => s.accounts)
  const [picked, setPicked] = useState<ClientKind>()
  const [others, setOthers] = useState(false)
  const [busy, setBusy] = useState(false)
  /** The account being set up; `missing` when its CLI has to be installed first. */
  const [going, setGoing] = useState<{ account: Account; missing: boolean } | null>(null)
  const row = useSetup((s) => s.rows.find((r) => r.account.id === going?.account.id))
  useEffect(() => void useSetup.getState().loadAgents(), [])
  const chosen = picked ?? MAIN.find((c) => agents[c]?.installed) ?? MAIN[0]
  const installed = agents[chosen]?.installed

  /** Signs `account` in, unless its CLI already is; without the CLI, shows how to install it. */
  async function go(account: Account) {
    if (!(await useSetup.getState().hasCli(account.client))) {
      await useSetup.getState().load()
      return setGoing({ account, missing: true })
    }
    await useApp.getState().refreshAccount(account.id)
    const status = useApp.getState().status[account.id]
    if (status === 'unknown' || !status?.signedIn) {
      setGoing({ account, missing: false })
    }
  }

  /** Goes on with the picked agent: the account it has, or a first one on the CLI's own sign-in. */
  async function start() {
    setBusy(true)
    try {
      const account =
        accounts.find((a) => a.client === chosen) ??
        (await useApp
          .getState()
          .addAccount(chosen, t(`clients.${chosen}`), ACCOUNT_COLORS[0], true))
      if (account) {
        await go(account)
      }
    } catch (e) {
      toastError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }

  if (going?.missing && row) {
    return (
      <FirstScreen title={t('onboarding.agent.title')} body={t('onboarding.agent.body')}>
        <ul>
          <DeviceRow row={row} />
        </ul>
        <Button variant="ghost" size="sm" className="mt-4" onClick={() => setGoing(null)}>
          {t('onboarding.agent.back')}
        </Button>
      </FirstScreen>
    )
  }
  return (
    <FirstScreen title={t('onboarding.agent.title')} body={t('onboarding.agent.body')}>
      <div
        role="radiogroup"
        aria-label={t('onboarding.agent.title')}
        className="grid gap-2.5 sm:grid-cols-2"
      >
        {MAIN.map((c) => (
          <Card
            key={c}
            icon={<ClientBadge client={c} size={18} />}
            title={t(`clients.${c}`)}
            hint={t(
              agents[c]?.installed ? 'onboarding.agent.installed' : 'onboarding.agent.missing'
            )}
            picked={c === chosen}
            onClick={() => setPicked(c)}
          />
        ))}
        <Card
          title={t('onboarding.agent.other')}
          hint={t('onboarding.agent.otherList', { n: CLIENT_ORDER.length - MAIN.length - NAMED })}
          onClick={() => setOthers(true)}
        />
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onSkip}>
          {t('onboarding.agent.skip')}
        </Button>
        <Button disabled={busy} onClick={() => void start()}>
          {t(installed ? 'onboarding.agent.signIn' : 'onboarding.agent.install', {
            name: t(`clients.${chosen}`)
          })}
        </Button>
      </div>
      {others && (
        <AccountDialog
          open
          editing={null}
          client="open_code"
          onOpenChange={setOthers}
          onAdded={(a) => void go(a).catch(toastError)}
        />
      )}
      {going && !going.missing && (
        <SignInDialog
          account={going.account}
          onClose={() => {
            // A CLI that can't tell whether it is signed in: finishing counts.
            void useSetup.getState().signInEnded(going.account.id)
            setGoing(null)
          }}
        />
      )}
    </FirstScreen>
  )
}
