/**
 * Adds an MCP server, or changes where one is on (Phase 4 §6.7.3): the accounts and projects are
 * ticked here, and Save runs each CLI's own command. A key is asked for by the name of its
 * environment variable. What a CLI can't do is shown as lines to add by hand.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  mcpServersKnown,
  mcpServersSave,
  type Account,
  type ApiError,
  type McpSetup,
  type SharedServer
} from '../../lib/api'
import { cn } from '../../lib/cn'
import { errorText } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { Pick } from '../issues/parts'
import { useReply } from '../issues/useReply'
import { KNOWN_CONNECTORS } from '../market/known'
import { byHand, limitOf, MCP_CLIENTS, placesOf } from './servers'

const LABEL = 'mb-1 block text-[13px] text-muted-foreground'
/** The first entry of the known servers: the user types the address. */
const CUSTOM = 'custom'

/** A server the agents have and Nexum's list doesn't: what they tell of it, and where it is on. */
export type Found = { name: string; shows: string; on: string[] }

/** The dialog. `server` null adds a new one; `taken` are the names in use. */
export function McpServerDialog({
  server,
  found,
  taken,
  onClose,
  onSaved
}: {
  server: SharedServer | null
  /** One the user set up in the agents themselves, to be managed here from now on. */
  found?: Found
  taken: string[]
  onClose: () => void
  /** `added`: the accounts whose agent got the server just now. */
  onSaved: (name: string, added: string[]) => void
}) {
  const { t } = useTranslation()
  const accounts = useApp((s) => s.accounts)
  const projects = useApp((s) => s.projects)
  const [name, setName] = useState(server?.setup.name ?? found?.name ?? '')
  const [target, setTarget] = useState(server?.setup.target ?? '')
  const [keys, setKeys] = useState(server?.setup.keys.join(' ') ?? '')
  const [on, setOn] = useState<string[]>(() =>
    server
      ? [...new Set(server.places.map((p) => p.accountId))]
      : found
        ? found.on
        : accounts.filter((a) => MCP_CLIENTS.includes(a.client)).map((a) => a.id)
  )
  // null: every project.
  const [only, setOnly] = useState<string[] | null>(() => {
    const some = server?.places.flatMap((p) => (p.projectId ? [p.projectId] : [])) ?? []
    return some.length > 0 ? [...new Set(some)] : null
  })
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const setup: McpSetup = {
    name: name.trim(),
    target: target.trim(),
    keys: keys.split(/[\s,]+/).filter(Boolean)
  }
  const has = (id: string) => !!found?.on.includes(id)
  const used = !server && taken.includes(setup.name)
  const ready = setup.name && setup.target && !used && only?.length !== 0
  const chosen = accounts.filter(
    (a) => has(a.id) || (on.includes(a.id) && !limitOf(a.client, setup, !!only))
  )

  /** Saves; what a CLI refused is told here, and the rest is kept. */
  const save = async () => {
    setBusy(true)
    try {
      const places = placesOf(
        chosen.map((a) => a.id),
        only
      )
      const results = await mcpServersSave(setup, places, found?.on)
      const failed = results.filter((r) => !r.ok)
      const added = chosen.filter((a) => results.some((r) => r.ok && r.accountId === a.id))
      onSaved(
        setup.name,
        added.map((a) => a.id)
      )
      if (failed.length === 0) {
        onClose()
        return
      }
      setProblems(
        failed.map((r) => {
          const who = accounts.find((a) => a.id === r.accountId)?.name ?? ''
          return t('mcp.failedFor', { who, why: r.message })
        })
      )
    } catch (e) {
      setProblems([errorText(e as ApiError)])
    }
    setBusy(false)
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-h-[85vh] w-[520px] overflow-auto">
        <DialogTitle>
          {server
            ? setup.name
            : found
              ? t('mcp.manageTitle', { name: found.name })
              : t('mcp.addTitle')}
        </DialogTitle>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          {server ? (
            <p className="font-mono text-[13px] break-all text-muted-foreground">{setup.target}</p>
          ) : (
            <>
              {found ? (
                <p className="text-[13px] text-muted-foreground">{t('mcp.manageText')}</p>
              ) : (
                <>
                  <Known
                    onPick={(id, url) => {
                      setName(id)
                      setTarget(url)
                    }}
                  />
                  <Field
                    label={t('mcp.name')}
                    value={name}
                    onChange={setName}
                    error={used && t('mcp.nameUsed')}
                  />
                </>
              )}
              <Field
                label={t('mcp.target')}
                value={target}
                onChange={setTarget}
                hint={t('mcp.targetHint')}
                placeholder={found?.shows}
                code
              />
              <Field
                label={t('mcp.keys')}
                value={keys}
                onChange={setKeys}
                hint={t('mcp.keysHint')}
                code
              />
            </>
          )}
          {/* The agents that have it have it everywhere. */}
          <fieldset hidden={!!found}>
            <legend className={LABEL}>{t('mcp.projects')}</legend>
            <Tick checked={!only} onChange={(all) => setOnly(all ? null : [])}>
              {t('mcp.allProjects')}
            </Tick>
            {only &&
              projects.map((p) => (
                <Tick
                  key={p.id}
                  checked={only.includes(p.id)}
                  onChange={(yes) =>
                    setOnly(yes ? [...only, p.id] : only.filter((id) => id !== p.id))
                  }
                >
                  {p.name}
                </Tick>
              ))}
          </fieldset>
          <fieldset>
            <legend className={LABEL}>{t('mcp.accounts')}</legend>
            {accounts.map((a) => (
              <AccountRow
                key={a.id}
                account={a}
                setup={setup}
                someProjects={!!only}
                checked={on.includes(a.id)}
                has={has(a.id)}
                wasOn={!!server?.places.some((p) => p.accountId === a.id)}
                onChange={(yes) => setOn(yes ? [...on, a.id] : on.filter((id) => id !== a.id))}
              />
            ))}
          </fieldset>
          <p className="text-[13px] text-faint">{t('mcp.newChats')}</p>
          {problems.length > 0 && (
            <ul role="alert" className="text-[13px] break-words text-red">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={busy || !ready}>
              {busy ? t('mcp.saving') : t('mcp.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** A text field with its label, and a hint or an error a screen reader tells after it. */
function Field(p: {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: string
  placeholder?: string
  error?: string | false
  code?: boolean
}) {
  const id = useId()
  const note = p.error || p.hint
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {p.label}
      </label>
      <Input
        id={id}
        className={p.code ? 'font-mono' : undefined}
        value={p.value}
        placeholder={p.placeholder}
        aria-invalid={!!p.error}
        aria-describedby={note ? `${id}-note` : undefined}
        onChange={(e) => p.onChange(e.target.value)}
      />
      {note && (
        <p
          id={`${id}-note`}
          className={cn('mt-1 text-[13px]', p.error ? 'text-red' : 'text-faint')}
        >
          {note}
        </p>
      )}
    </div>
  )
}

/** The well-known servers; the backend knows their addresses. */
function Known({ onPick }: { onPick: (id: string, url: string) => void }) {
  const { t } = useTranslation()
  const { data } = useReply('known', mcpServersKnown)
  const [id, setId] = useState(CUSTOM)
  return (
    <Pick
      label={t('mcp.known')}
      className="self-start"
      value={id}
      options={[
        { value: CUSTOM, label: t('mcp.custom') },
        ...(data ?? []).map(([known]) => ({
          value: known,
          label: KNOWN_CONNECTORS.find((c) => c.id === known)?.name ?? known
        }))
      ]}
      onChange={(next) => {
        setId(next)
        const found = data?.find(([known]) => known === next)
        onPick(found?.[0] ?? '', found?.[1] ?? '')
      }}
    />
  )
}

/** A checkbox with its text. */
function Tick({
  checked,
  disabled,
  onChange,
  children
}: {
  checked: boolean
  disabled?: boolean
  onChange: (yes: boolean) => void
  children: ReactNode
}) {
  return (
    <label className="flex items-center gap-2 py-1 text-[14px]">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(c) => onChange(c === true)}
      />
      {children}
    </label>
  )
}

/** One account: its tick or, where its CLI can't, why and what to do instead. */
function AccountRow({
  account,
  setup,
  someProjects,
  checked,
  has,
  wasOn,
  onChange
}: {
  account: Account
  setup: McpSetup
  someProjects: boolean
  checked: boolean
  /** The user set it up there: it stays as it is. */
  has: boolean
  wasOn: boolean
  onChange: (yes: boolean) => void
}) {
  const { t } = useTranslation()
  const limit = has ? null : limitOf(account.client, setup, someProjects)
  const client = t(`clients.${account.client}`)
  const on = checked && !limit
  return (
    <div>
      <Tick checked={on} disabled={!!limit || has} onChange={onChange}>
        <span>{client}</span>
        <span className="text-muted-foreground">{account.name}</span>
        {has && <span className="text-[13px] text-faint">{t('mcp.hasIt')}</span>}
      </Tick>
      {limit === 'noProjects' && (
        <p className="pl-6 text-[13px] text-faint">{t('mcp.noProjects', { client })}</p>
      )}
      {limit === 'byHand' && setup.name && setup.target && (
        <details className="pl-6 text-[13px] text-faint">
          <summary className="cursor-pointer">{t('mcp.byHand', { client })}</summary>
          <pre className="mt-1 overflow-auto rounded-md border border-border bg-background p-2 font-mono text-[12px] text-foreground select-text">
            {byHand(account.client, setup)}
          </pre>
        </details>
      )}
      {account.client === 'open_code' && wasOn && !on && (
        <p className="pl-6 text-[13px] text-warning">
          {t('mcp.removeOpenCode', { name: setup.name })}
        </p>
      )}
    </div>
  )
}
