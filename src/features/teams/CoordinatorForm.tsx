/**
 * New team → Coordinator and workers (Phase 4 §6.7.4): a name, the goal, and who coordinates.
 * The coordinator picks its workers itself.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { Account } from '../../lib/api'
import { useApp } from '../../stores/app'
import { AccountSelect, ModeSelect } from './pickers'

/** The form and its buttons. */
export function CoordinatorForm(p: {
  projectId: string
  accounts: Account[]
  noRepo?: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const createCoordinator = useApp((s) => s.createCoordinator)
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const [accountId, setAccountId] = useState(p.accounts[0]?.id ?? '')
  const [permissionMode, setMode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const client = p.accounts.find((a) => a.id === accountId)?.client ?? 'claude'
  /** Makes the coordinator; its chat opens. */
  const start = async () => {
    setBusy(true)
    const made = await createCoordinator({
      projectId: p.projectId,
      accountId,
      name: name.trim(),
      goal: goal.trim(),
      permissionMode
    })
    setBusy(false)
    if (made) {
      p.onClose()
    }
  }
  return (
    <>
      <label className="mb-3 block">
        <span className="mb-1 block text-[13px] text-muted-foreground">{t('teams.crew.name')}</span>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('teams.crew.namePlaceholder')}
        />
      </label>
      <label className="mb-3 block">
        <span className="mb-1 block text-[13px] text-muted-foreground">{t('teams.crew.goal')}</span>
        <Textarea
          rows={4}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder={t('teams.crew.goalPlaceholder')}
        />
      </label>
      <div className="mb-2 grid grid-cols-[1fr_150px] gap-2.5">
        <AccountSelect
          label={t('teams.crew.account')}
          accounts={p.accounts}
          value={accountId}
          onChange={(id) => {
            setAccountId(id)
            setMode(null)
          }}
        />
        <ModeSelect
          label={t('teams.crew.mode')}
          client={client}
          value={permissionMode}
          onChange={setMode}
        />
      </div>
      <p className="mb-3 text-[13px] text-faint">{t('teams.crew.note')}</p>
      <div className="flex items-center justify-end gap-2">
        {p.noRepo && <span className="flex-1 text-[13px] text-red">{t('teams.new.needsGit')}</span>}
        <Button type="button" variant="ghost" onClick={p.onClose}>
          {t('teams.new.cancel')}
        </Button>
        <Button
          type="button"
          disabled={busy || p.noRepo || !name.trim() || !goal.trim() || !accountId}
          onClick={() => void start()}
        >
          {t('teams.crew.start')}
        </Button>
      </div>
    </>
  )
}
