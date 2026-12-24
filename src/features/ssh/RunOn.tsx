/**
 * A draft's "Run on" (Phase 4 §6.8.4): this computer or an SSH host, and on a host the project's
 * folder and the sign-in to use there. The new worktree and its agent are then on that host.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import { Input } from '../../components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { Separator } from '../../components/ui/separator'
import * as api from '../../lib/api'
import type { Account, ApiError, HostRow } from '../../lib/api'
import { hostOf } from '../../lib/place'
import { errorText, toastError } from '../../lib/toast'
import {
  accountOf,
  draftAccount,
  draftHost,
  draftParts,
  useApp,
  type WorktreeChoice
} from '../../stores/app'
import { useHosts } from '../../stores/hosts'
import { SignInDialog } from '../accounts/SignInDialog'
import { HostAccounts } from './HostAccounts'
import { HostDialog } from './HostDialog'
import { HostDot } from './HostDot'
import { Machines } from './Machines'

const LABEL = 'px-2 pb-0.5 text-[12px] text-muted-foreground'
const ROW =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent'

/** Moves the project's draft to a host, or back to this computer. */
export function runOn(projectId: string, host: WorktreeChoice['host']) {
  const s = useApp.getState()
  const { choice } = draftParts(s.draft, projectId)
  const before = draftHost(s, projectId)
  /** The CLI the draft has with a host's account, or with its own. */
  const client = (h: WorktreeChoice['host']) =>
    (h?.accountId ? accountOf(s, h.accountId) : draftAccount(s, projectId))?.client
  void s.setOptions(null, {
    useWorktree: true,
    worktree: {
      projectId,
      name: '',
      branch: '',
      ...choice,
      // A branch of one computer may not be on the other.
      base: before?.id === host?.id ? (choice?.base ?? null) : null,
      host
    },
    // Another CLI has other models and modes.
    ...(client(before) !== client(host) && { model: null, effort: null, permissionMode: null })
  })
}

/** Picks a host, then a sign-in there: the draft's own CLI if it can, else the first that can. */
async function pickHost(projectId: string, id: string) {
  runOn(projectId, { id, accountId: null })
  await useHosts.getState().loadAccounts(id)
  const s = useApp.getState()
  const now = draftHost(s, projectId)
  if (now?.id !== id || now.accountId) {
    return
  }
  const mine = draftAccount(s, projectId)?.client
  const ready = s.hostAccounts.filter((a) => {
    const known = s.status[a.id]
    return hostOf(a.configDir) === id && !(typeof known === 'object' && !known.signedIn)
  })
  const first = ready.find((a) => a.client === mine) ?? ready[0]
  if (first) {
    runOn(projectId, { id, accountId: first.id })
  }
}

/** The button and its popover. */
export function RunOn({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [signIn, setSignIn] = useState<Account | null>(null)
  const list = useHosts((s) => s.list)
  const picked = useApp((s) => draftHost(s, projectId))
  const row = list?.find((h) => h.host.id === picked?.id)
  const name = row?.host.name ?? t('ssh.here')
  /** Picks a host that is ready; one that is not gets what it lacks. */
  const choose = ({ host, state, helper }: HostRow) => {
    if (state !== 'on') {
      void useHosts.getState().connect(host.id)
    } else if (helper === 'on') {
      void pickHost(projectId, host.id)
    } else {
      useHosts.getState().askInstall({ id: host.id, name: host.name, old: helper === 'old' })
    }
  }
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t('ssh.runOnNow', { name })}
            className="flex max-w-44 items-center gap-1.5 rounded-md bg-default px-2 py-0.5 text-[12.5px] whitespace-nowrap text-muted-foreground hover:text-foreground"
          >
            {row && <HostDot state={row.state} />}
            <span className="truncate">{name}</span>
            <ChevronDownIcon aria-hidden size={12} className="flex-none" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[340px] p-1.5">
          <div className={LABEL}>{t('ssh.runOn')}</div>
          <button
            type="button"
            aria-pressed={!row}
            onClick={() => runOn(projectId, undefined)}
            className={ROW}
          >
            {t('ssh.here')}
            {!row && <CheckIcon aria-hidden className="ml-auto size-3.5" />}
          </button>
          {list?.map((h) => (
            <button
              key={h.host.id}
              type="button"
              aria-label={h.host.name}
              aria-pressed={h === row}
              onClick={() => choose(h)}
              className={ROW}
            >
              <HostDot state={h.state} />
              <span className="min-w-0 truncate">{h.host.name}</span>
              <span className="ml-auto flex-none text-[12.5px] text-muted-foreground">
                <Hint row={h} picked={h === row} />
              </span>
            </button>
          ))}
          <Separator className="my-1" />
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              setAdding(true)
            }}
            className={ROW}
          >
            {t('ssh.addHost')}
          </button>
          <Machines projectId={projectId} onAsk={() => setOpen(false)} />
          {row && picked && row.state === 'on' && row.helper === 'on' && (
            <div key={row.host.id} className="flex flex-col gap-2 pt-1.5">
              <Folder host={row.host} projectId={projectId} />
              <div>
                <div className={LABEL}>{t('ssh.agentAndAccount')}</div>
                <HostAccounts
                  host={row.host}
                  picked={picked.accountId}
                  onPick={(a) => runOn(projectId, { id: row.host.id, accountId: a.id })}
                  onSignIn={(a) => {
                    setOpen(false)
                    setSignIn(a)
                  }}
                />
              </div>
            </div>
          )}
        </PopoverContent>
      </Popover>
      {adding && <HostDialog host={null} onClose={() => setAdding(false)} />}
      {signIn && <SignInDialog account={signIn} onClose={() => setSignIn(null)} />}
    </>
  )
}

/** What a click on a host does, when that is not picking it. */
function Hint({ row, picked }: { row: HostRow; picked: boolean }) {
  const { t } = useTranslation()
  if (row.state === 'connecting') {
    return t('ssh.state.connecting')
  }
  if (row.state !== 'on') {
    return t('ssh.connect')
  }
  if (row.helper !== 'on') {
    return t(row.helper === 'old' ? 'ssh.updateHelper' : 'ssh.installHelper')
  }
  return picked ? <CheckIcon aria-hidden className="size-3.5" /> : null
}

/** Where the project is on the host, kept once it was said. */
function Folder({ host, projectId }: { host: HostRow['host']; projectId: string }) {
  const { t } = useTranslation()
  const project = useApp((s) => s.projects.find((p) => p.id === projectId)?.name ?? '')
  const [saved, setSaved] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  useEffect(() => {
    let gone = false
    api
      .sshFolder(host.id, projectId)
      .then((folder) => {
        if (!gone && folder) {
          setSaved(folder)
          // What was typed meanwhile stays.
          setText((now) => now || folder)
        }
      })
      .catch((e: ApiError) => toastError(e))
    return () => void (gone = true)
  }, [host.id, projectId])
  /** Keeps what was typed, if it is a repository there. */
  const save = async () => {
    if (!text.trim() || text === saved) {
      return
    }
    try {
      const folder = await api.sshSetFolder(host.id, projectId, text)
      setSaved(folder)
      setText(folder)
      setError(null)
    } catch (e) {
      setError(e as ApiError)
    }
  }
  const label = t('ssh.folderOn', { name: host.name })
  return (
    <div>
      <div aria-hidden className={LABEL}>
        {label}
      </div>
      <Input
        aria-label={label}
        value={text}
        placeholder={t('ssh.folderHint', { name: project })}
        spellCheck={false}
        autoCapitalize="off"
        className="h-8 font-mono text-[12.5px]"
        onChange={(e) => {
          setText(e.target.value)
          setError(null)
        }}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void save()
          }
        }}
      />
      {error && (
        <p role="alert" className="px-2 pt-1 text-[12.5px] text-red">
          {errorText(error)}
        </p>
      )}
    </div>
  )
}
