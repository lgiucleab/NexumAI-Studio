/**
 * Add or edit an account. Adding asks for its agent and a name; its color and (when no account of
 * that agent uses it yet) whether to use the CLI's existing login are under "More options".
 * Editing has its name, color and icon.
 */
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '../../components/ui/dialog'
import type { Account, ClientKind } from '../../lib/api'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { useSetup } from '../../stores/setup'
import { Field } from '../../components/Field'
import { MoreOptions } from '../settings/rows'
import { AgentPicker } from './AgentPicker'
import { ACCOUNT_ICONS } from './mark'

/** The colors an account can take (plan 1b, Global Constraints). */
export const ACCOUNT_COLORS = ['#e0a458', '#b5838d', '#6b8afd', '#4ade80', '#f472b6', '#facc15']

/**
 * Props: `editing` is the account to edit, or null to add one; `client`
 * presets the provider of a new account; `onAdded` runs after adding.
 */
type Props = {
  open: boolean
  editing: Account | null
  client?: ClientKind
  onOpenChange: (open: boolean) => void
  onAdded: (account: Account) => void
}

/** The add/edit account dialog. */
export function AccountDialog({ open, editing, client: preset, onOpenChange, onAdded }: Props) {
  const { t } = useTranslation()
  const accounts = useApp((s) => s.accounts)
  const addAccount = useApp((s) => s.addAccount)
  const updateAccount = useApp((s) => s.updateAccount)
  const [client, setClient] = useState<ClientKind>(preset ?? 'claude')
  const defaultFree = !accounts.some((a) => a.client === client && a.configDir === null)
  const unused =
    ACCOUNT_COLORS.find((c) => !accounts.some((a) => a.color === c)) ?? ACCOUNT_COLORS[0]
  const [name, setName] = useState(editing?.name ?? '')
  const [color, setColor] = useState(editing?.color ?? unused)
  const [icon, setIcon] = useState<string | null>(editing?.icon ?? null)
  const [useDefault, setUseDefault] = useState(defaultFree)
  // A CLI with one sign-in per computer has one account, on that sign-in.
  const single = useSetup((s) => s.agents[client]?.severalAccounts === false)
  const nameId = useId()
  const taken = !editing && single && accounts.some((a) => a.client === client)

  /** Saves and closes; adding hands the new account to `onAdded`. */
  async function submit() {
    if (!name.trim() || taken) {
      return
    }
    if (editing) {
      await updateAccount(editing.id, name.trim(), color, icon)
      onOpenChange(false)
      return
    }
    const account = await addAccount(
      client,
      name.trim(),
      color,
      single || (useDefault && defaultFree)
    )
    onOpenChange(false)
    if (account) {
      onAdded(account)
    }
  }

  const colors = (
    <div className="flex flex-col gap-1 py-3 text-[13px] text-muted-foreground">
      {t('accounts.color')}
      <div className="flex gap-2" role="radiogroup" aria-label={t('accounts.color')}>
        {ACCOUNT_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === color}
            aria-label={c}
            onClick={() => setColor(c)}
            className={cn(
              'h-6 w-6 rounded-full',
              c === color && 'ring-2 ring-foreground ring-offset-2 ring-offset-background-secondary'
            )}
            style={{ background: c }}
          />
        ))}
      </div>
    </div>
  )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[560px]">
        <DialogTitle>{t(editing ? 'accounts.editTitle' : 'accounts.add')}</DialogTitle>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {!editing && (
            <div className="flex flex-col gap-1 text-[13px] text-muted-foreground">
              <p>{t('accounts.choose')}</p>
              <AgentPicker value={client} onChange={setClient} />
              {/* OpenCode is the way in for people building with their own provider API key. */}
              {client === 'open_code' && (
                <p className="text-[13px] text-faint">{t('accounts.openCodeByok')}</p>
              )}
              {single && (
                <p className="text-[13px] text-faint">
                  {t('accounts.oneLogin', { client: t(`clients.${client}`) })}
                </p>
              )}
            </div>
          )}
          <Field label={t('accounts.name')} htmlFor={nameId} hint={t('accounts.nameHint')}>
            <Input
              id={nameId}
              aria-describedby={`${nameId}-hint`}
              autoFocus={!!editing}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('accounts.namePlaceholder')}
            />
          </Field>
          {editing && colors}
          {editing && (
            <div className="flex flex-col gap-1 text-[13px] text-muted-foreground">
              {t('accounts.icon')}
              <div
                className="grid grid-cols-8 gap-1.5"
                role="radiogroup"
                aria-label={t('accounts.icon')}
              >
                {[null, ...ACCOUNT_ICONS].map((i) => (
                  <button
                    key={i ?? 'initial'}
                    type="button"
                    role="radio"
                    aria-checked={i === icon}
                    aria-label={i ?? t('accounts.iconInitial')}
                    onClick={() => setIcon(i)}
                    className={cn(
                      'grid h-8 place-items-center rounded-md border border-input text-[15px] text-muted-foreground',
                      i === icon && 'border-primary bg-primary-soft text-primary'
                    )}
                  >
                    {i ?? name.trim().slice(0, 1).toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!editing && (
            <MoreOptions>
              {colors}
              {defaultFree && !single && (
                <label className="flex items-start gap-2 py-3 text-[13px]">
                  <Switch className="mt-0.5" checked={useDefault} onCheckedChange={setUseDefault} />
                  <span>
                    {t('accounts.useDefault')}
                    <DialogDescription className="mt-0.5 mb-0">
                      {t('accounts.useDefaultHint', { client: t(`clients.${client}`) })}
                    </DialogDescription>
                  </span>
                </label>
              )}
            </MoreOptions>
          )}
          <DialogFooter>
            <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!name.trim() || taken}>
              {t(editing ? 'accounts.save' : 'accounts.signIn')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
