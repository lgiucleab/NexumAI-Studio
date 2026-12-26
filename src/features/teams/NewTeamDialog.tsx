/**
 * New team: a coordinator that starts its own workers, or three built-in roles
 * in one worktree, each with an account and a mode, and automatic hand-over
 * with its round limit (nothing is sent to those until the owner does).
 */
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { Segmented } from '../settings/rows'
import type { Account, ClientKind, NewTeam, TeamRole } from '../../lib/api'
import { CoordinatorForm } from './CoordinatorForm'
import { AccountSelect, ModeSelect } from './pickers'

const ROLES: TeamRole[] = ['planner', 'builder', 'reviewer']

/** A role's starting mode: the Builder edits, the others only plan. */
function defaultMode(role: TeamRole, client: ClientKind): string | null {
  const [edits, plans] = {
    claude: ['acceptEdits', 'plan'],
    open_code: ['build', 'plan'],
    codex: ['auto', 'read-only']
  }[client as string] ?? [null, null]
  return role === 'builder' ? edits : plans
}

/** Props: the project, the chat-capable accounts, and what Start team does. */
type Props = {
  projectId: string
  accounts: Account[]
  /** The project can't have a worktree (no git repository or no commit): Start is disabled. */
  noRepo?: boolean
  onCreate: (newTeam: NewTeam) => Promise<boolean>
  onClose: () => void
}

/** The ready-made setup: its three roles and the hand-overs between them. */
function RolesForm({ projectId, accounts, noRepo, onCreate, onClose }: Props) {
  const { t } = useTranslation()
  const first = accounts[0]
  const [name, setName] = useState('')
  const [picks, setPicks] = useState(() =>
    ROLES.map((role) => ({
      role,
      accountId: first?.id ?? '',
      mode: first ? defaultMode(role, first.client) : null
    }))
  )
  const [auto, setAuto] = useState(false)
  const [rounds, setRounds] = useState(3)
  const [busy, setBusy] = useState(false)
  const client = (id: string) => accounts.find((a) => a.id === id)?.client ?? 'claude'

  /** Picks an account for a role; the mode resets to the role's default for that CLI. */
  const pickAccount = (role: TeamRole, accountId: string) =>
    setPicks((ps) =>
      ps.map((p) =>
        p.role === role ? { role, accountId, mode: defaultMode(role, client(accountId)) } : p
      )
    )
  const pickMode = (role: TeamRole, mode: string | null) =>
    setPicks((ps) => ps.map((p) => (p.role === role ? { ...p, mode } : p)))

  const start = async () => {
    setBusy(true)
    const made = await onCreate({
      projectId,
      name: name.trim(),
      agents: picks.map((p) => ({
        role: p.role,
        accountId: p.accountId,
        client: client(p.accountId),
        permissionMode: p.mode
      })),
      auto,
      maxRounds: rounds
    })
    setBusy(false)
    if (made) {
      onClose()
    }
  }

  return (
    <>
      <label className="mb-3 block">
        <span className="mb-1 block text-[13px] text-muted-foreground">{t('teams.new.task')}</span>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('teams.new.taskPlaceholder')}
        />
      </label>
      <div className="mb-3 overflow-hidden rounded-[9px] border border-border">
        {picks.map((p) => {
          const role = t(`teams.roles.${p.role}`)
          return (
            <div
              key={p.role}
              className="grid grid-cols-[82px_1fr_128px] items-center gap-2.5 border-t border-border px-3 py-2 first:border-t-0"
            >
              <b className="font-semibold">{role}</b>
              <AccountSelect
                label={t('teams.new.account', { role })}
                accounts={accounts}
                value={p.accountId}
                onChange={(v) => pickAccount(p.role, v)}
              />
              <ModeSelect
                label={t('teams.new.mode', { role })}
                client={client(p.accountId)}
                value={p.mode}
                onChange={(v) => pickMode(p.role, v)}
              />
              <span className="col-start-2 col-end-4 text-[13px] text-faint">
                {t(`teams.briefs.${p.role}`)}
              </span>
            </div>
          )
        })}
      </div>
      <label className="flex items-center gap-2 text-muted-foreground">
        <Switch checked={auto} onCheckedChange={setAuto} />
        {t('teams.new.auto')}
        <Input
          type="number"
          min={1}
          max={10}
          aria-label={t('teams.new.roundsLabel')}
          value={rounds}
          onChange={(e) => setRounds(Math.min(10, Math.max(1, Number(e.target.value) || 1)))}
          className="h-7 w-14 px-1.5"
        />
        {t('teams.new.rounds')}
      </label>
      <p className="pt-1 pb-3 text-[13px] text-faint">{t('teams.new.roundsHint')}</p>
      <div className="flex items-center justify-between">
        <span className={noRepo ? 'text-[13px] text-red' : 'text-[13px] text-faint'}>
          {t(noRepo ? 'teams.new.needsGit' : 'teams.new.worktree')}
        </span>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('teams.new.cancel')}
          </Button>
          <Button
            type="button"
            variant="default"
            disabled={busy || noRepo || !name.trim() || accounts.length === 0}
            onClick={() => void start()}
          >
            {t('teams.new.start')}
          </Button>
        </div>
      </div>
    </>
  )
}

/** The New team dialog: a coordinator with workers, or the ready-made setup of three roles. */
export function NewTeamDialog(p: Props) {
  const { t } = useTranslation()
  const [setup, setSetup] = useState<'crew' | 'roles'>('crew')
  return (
    <Dialog open onOpenChange={(o) => !o && p.onClose()}>
      <DialogContent className="w-[520px]">
        <DialogTitle>{t('teams.new.title')}</DialogTitle>
        {p.accounts.length > 0 && (
          <Segmented
            label={t('teams.crew.setup')}
            value={setup}
            onChange={setSetup}
            options={[
              { value: 'crew', label: t('teams.crew.title') },
              { value: 'roles', label: t('teams.crew.roles') }
            ]}
          />
        )}
        <DialogDescription>
          {t(setup === 'crew' ? 'teams.crew.body' : 'teams.new.body')}
        </DialogDescription>
        {p.accounts.length === 0 ? (
          <p className="text-muted-foreground">{t('teams.new.noAccounts')}</p>
        ) : (
          <div>{setup === 'crew' ? <CoordinatorForm {...p} /> : <RolesForm {...p} />}</div>
        )}
      </DialogContent>
    </Dialog>
  )
}
