/** Starts a chat on the computer: which project, account and model, and what it should do. */
import { useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { Switch } from '../components/ui/switch'
import { displayModel } from '../features/chat/modelName'
import type { ClientKind, ModelList } from '../lib/api'
import { useAnswer, type AskComputer } from './computer'
import type { LinkState } from './link'
import { BigButton, BOX, Connection, Foot, Header, Labelled } from './ui'

/** What a new chat can be made of, and what the last one was. */
type Options = {
  projects: { id: string; name: string }[]
  accounts: { id: string; name: string; client: ClientKind }[]
  last: { project: string; account: string; model: string | null } | null
}

/** The phone's own list, under a label. */
function Pick({ label, ...rest }: ComponentProps<'select'> & { label: string }) {
  return (
    <Labelled label={label}>
      <select {...rest} className={`${BOX} h-11 py-0`} />
    </Labelled>
  )
}

/** The form; `onStarted` gets the new chat's id. */
export function NewChatScreen(p: {
  state: LinkState
  computer: string | null
  ask: AskComputer
  onBack: () => void
  onStarted: (id: string) => void
  onError: (code: string) => void
}) {
  const { t } = useTranslation()
  const options = useAnswer<Options>(p.ask, 'options', {})
  const [picked, setPicked] = useState<{ project?: string; account?: string }>({})
  // Undefined: not touched, so the last chat's when it is that account's.
  const [chosen, setChosen] = useState<string | null>()
  const [text, setText] = useState('')
  const [apart, setApart] = useState(false)
  const [busy, setBusy] = useState(false)
  const last = options?.last
  const project = picked.project ?? last?.project ?? options?.projects[0]?.id
  const account = picked.account ?? last?.account ?? options?.accounts[0]?.id
  const lastModel = account === last?.account ? (last?.model ?? null) : null
  const model = chosen === undefined ? lastModel : chosen
  const list = useAnswer<ModelList>(p.ask, account ? 'models' : null, { account })
  const models = [...new Set([model, ...(list?.main ?? []), ...(list?.more ?? [])])].filter(
    (m) => m !== null
  )

  const accountName = (a: Options['accounts'][number]) => `${t(`clients.${a.client}`)} · ${a.name}`

  const start = async () => {
    setBusy(true)
    const args = { project, account, model, worktree: apart, text }
    const made = await p.ask<{ id: string; error: string | null }>('create', args)
    setBusy(false)
    if (made) {
      p.onStarted(made.id)
      if (made.error) {
        p.onError(made.error)
      }
    }
  }

  return (
    <>
      <Header
        title={t('mobile.newChat')}
        sub={<Connection state={p.state} computer={p.computer} />}
        onBack={p.onBack}
      />
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
        <Pick
          label={t('mobile.project')}
          value={project}
          onChange={(e) => setPicked({ ...picked, project: e.target.value })}
        >
          {options?.projects.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Pick>
        <Pick
          label={t('mobile.account')}
          value={account}
          onChange={(e) => {
            setPicked({ ...picked, account: e.target.value })
            setChosen(undefined)
          }}
        >
          {options?.accounts.map((x) => (
            <option key={x.id} value={x.id}>
              {accountName(x)}
            </option>
          ))}
        </Pick>
        <Pick
          label={t('mobile.model')}
          value={model ?? ''}
          onChange={(e) => setChosen(e.target.value || null)}
        >
          <option value="">{t('chat.options.modelDefault')}</option>
          {models.map((m) => (
            <option key={m} value={m}>
              {displayModel(m)}
            </option>
          ))}
        </Pick>
        <Labelled label={t('mobile.text')}>
          <textarea
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('mobile.what')}
            className={BOX}
          />
        </Labelled>
        <label className="flex min-h-11 items-center gap-3">
          <span className="flex-1">
            {t('mobile.apart')}
            <span className="block text-[12px] text-muted-foreground">{t('mobile.apartHint')}</span>
          </span>
          <Switch aria-label={t('mobile.apart')} checked={apart} onCheckedChange={setApart} />
        </label>
      </div>
      <Foot>
        <BigButton
          disabled={busy || p.state !== 'online' || !project || !account || !text.trim()}
          onClick={() => void start()}
        >
          {t(busy ? 'mobile.starting' : 'mobile.start')}
        </BigButton>
      </Foot>
    </>
  )
}
