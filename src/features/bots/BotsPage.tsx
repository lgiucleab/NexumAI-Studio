/**
 * The Bots rail page (Phase 4 §6.7.8, after Orca's Bots): the Telegram bots you write to from
 * the phone, whose agents work on this computer.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BotIcon, PlusIcon } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { EmptyState } from '../../components/ui/empty-state'
import { botsRemove, type ApiError, type BotRow } from '../../lib/api'
import { usePolicy } from '../../lib/policy'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { useBots } from '../../stores/bots'
import { RailPage, RailPageHeader } from '../rail/RailPage'
import { AskDialog, type Ask } from '../settings/AskDialog'
import { LockedRow } from '../settings/LockedRow'
import { BotCard } from './BotCard'
import { BotDialog } from './BotDialog'

/** The page: a row for each bot. */
export function BotsPage() {
  const { t } = useTranslation()
  const list = useBots((s) => s.list)
  const load = useBots((s) => s.load)
  const ready = useApp((s) => s.projects.length > 0 && s.accounts.length > 0)
  /** The bot in the dialog; null is a new one. */
  const [editing, setEditing] = useState<BotRow['bot'] | null | undefined>(undefined)
  const [ask, setAsk] = useState<Ask | null>(null)
  useEffect(() => void load(), [load])
  /** Asks first: a token is shown only by BotFather. */
  const remove = ({ id, setup }: BotRow['bot']) =>
    setAsk({
      title: t('bots.removeTitle', { name: setup.name }),
      body: t('bots.removeBody'),
      yes: t('common.remove'),
      run: () => botsRemove(id).catch((e: ApiError) => toastError(e))
    })
  const off = usePolicy((p) => p.denied.includes('bots'))
  const empty = list?.length === 0
  // On an empty page the one button is in the middle, else in the header.
  const add = (
    <Button size="sm" disabled={!ready || off} onClick={() => setEditing(null)}>
      {!empty && <PlusIcon aria-hidden />}
      {t('bots.new')}
    </Button>
  )
  return (
    <RailPage
      label={t('rail.pages.bots')}
      header={
        <RailPageHeader
          title={t('rail.pages.bots')}
          count={list?.length}
          actions={!empty && !off && add}
        />
      }
    >
      {off && (
        <div className="w-full max-w-[640px] px-6 pt-2">
          <LockedRow title={t('rail.pages.bots')} />
        </div>
      )}
      {empty && !off && (
        <EmptyState icon={BotIcon} title={t('bots.empty')} description={t('bots.about')}>
          {add}
        </EmptyState>
      )}
      <div className="flex w-full max-w-[640px] flex-col px-6 py-2 empty:hidden">
        {list?.map((row) => (
          <BotCard
            key={row.bot.id}
            row={row}
            onEdit={() => setEditing(row.bot)}
            onRemove={() => remove(row.bot)}
          />
        ))}
      </div>
      {editing !== undefined && <BotDialog bot={editing} onClose={() => setEditing(undefined)} />}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </RailPage>
  )
}
