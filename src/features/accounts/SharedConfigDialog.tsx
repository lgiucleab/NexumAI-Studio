/**
 * "Share config": copies one Claude account's own files (CLAUDE.md, settings,
 * skills…) to other Claude accounts. Shows how each account compares, warns
 * about hooks that name the source's folder, and backs up what it replaces.
 * The body is `SharedConfigPanel`, which Settings → Accounts and agents also shows.
 */
import { toastError } from '../../lib/toast'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { TriangleAlertIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import * as api from '../../lib/api'
import type { ApiError, ItemState, SharedStatus } from '../../lib/api'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { accountMark } from './mark'

const STATE_CLASS: Record<ItemState, string> = {
  same: 'text-faint',
  differs: 'text-caution',
  missing: 'text-muted-foreground'
}

/** The dialog; `onClose` hides it, and `only` is the one item ticked at first. */
export function SharedConfigDialog({ onClose, only }: { onClose: () => void; only?: string }) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[640px]">
        <DialogTitle>{t('shared.title')}</DialogTitle>
        <DialogDescription>{t('shared.body')}</DialogDescription>
        <SharedConfigPanel onClose={onClose} only={only} />
      </DialogContent>
    </Dialog>
  )
}

/** The source picker, comparison table and copy button; without `onClose` there is no Cancel. */
export function SharedConfigPanel({ onClose, only }: { onClose?: () => void; only?: string }) {
  const { t } = useTranslation()
  const accounts = useApp((s) => s.accounts)
  const claude = accounts.filter((a) => a.client === 'claude')
  const [source, setSource] = useState(
    () => (claude.find((a) => a.configDir === null) ?? claude[0])?.id ?? ''
  )
  const [status, setStatus] = useState<SharedStatus | null>(null)
  // Items and accounts changed by hand: all (or only `only`) start ticked.
  const [changedItems, setChangedItems] = useState<Set<string>>(new Set())
  const [offTargets, setOffTargets] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<number | null>(null)

  // Bumped after a copy so the table is read again.
  const [reads, setReads] = useState(0)
  useEffect(() => {
    if (!source) {
      return
    }
    let live = true
    api.sharedConfigStatus(source).then(
      (st) => live && setStatus(st),
      (e: ApiError) => toastError(e)
    )
    return () => {
      live = false
    }
  }, [source, reads])

  const ticked = (item: string) => (!only || item === only) !== changedItems.has(item)
  const sourceName = claude.find((a) => a.id === source)?.name ?? ''
  const items = (status?.items ?? []).filter((i) => i.count !== null && ticked(i.name))
  const targets = (status?.targets ?? []).filter((x) => !offTargets.has(x.accountId))
  // Whether some ticked cell is not already "same": otherwise a copy would do nothing.
  const changes = targets.some((x) =>
    items.some((i) => x.states[status!.items.indexOf(i)] !== 'same')
  )

  /** Copies the ticked items to the ticked accounts, then reads the table again. */
  async function copy() {
    setBusy(true)
    try {
      const r = await api.sharedConfigCopy(
        source,
        targets.map((x) => x.accountId),
        items.map((i) => i.name)
      )
      setDone(r.backedUp)
      setReads((n) => n + 1)
    } catch (e) {
      toastError(e as ApiError)
    }
    setBusy(false)
  }

  /** Adds or removes `key` from a set held in state. */
  const toggle = (set: (f: (s: Set<string>) => Set<string>) => void, key: string) =>
    set((s) => {
      const next = new Set(s)
      if (!next.delete(key)) {
        next.add(key)
      }
      return next
    })

  return (
    <>
      <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
        {t('shared.from')}
        <Select
          value={source}
          onValueChange={(v) => {
            setSource(v)
            // The old table belongs to the old source: no copying from it meanwhile.
            setStatus(null)
            setDone(null)
          }}
        >
          <SelectTrigger size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {claude.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.configDir === null ? `${a.name} · ${t('shared.defaultLogin')}` : a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      {status && status.targets.length === 0 && (
        <p className="text-[13px] text-caution">{t('shared.noTargets')}</p>
      )}
      {status && status.targets.length > 0 && (
        <table className="w-full border-collapse text-[14px]">
          <thead>
            <tr className="border-b border-border text-left text-[12px] text-faint">
              <th className="px-2 py-1.5 font-medium">{t('shared.item')}</th>
              {status.targets.map((x) => {
                const a = claude.find((c) => c.id === x.accountId)
                return (
                  <th key={x.accountId} className="px-2 py-1.5 text-center font-medium">
                    <label className="inline-flex items-center gap-1.5">
                      <Switch
                        aria-label={a?.name}
                        checked={!offTargets.has(x.accountId)}
                        onCheckedChange={() => toggle(setOffTargets, x.accountId)}
                      />
                      <span style={{ color: a?.color }}>{a && accountMark(a)}</span>
                      {a?.name}
                    </label>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {status.items.map((item, i) => (
              <tr
                key={item.name}
                className={cn('border-b border-border', item.count === null && 'text-faint')}
              >
                <td className="px-2 py-1.5">
                  <label className="flex items-center gap-2">
                    <Switch
                      aria-label={item.name}
                      disabled={item.count === null}
                      checked={item.count !== null && ticked(item.name)}
                      onCheckedChange={() => toggle(setChangedItems, item.name)}
                    />
                    <span className="font-mono">{item.name}</span>
                    <span className="text-faint">
                      {item.count === null
                        ? t('shared.notInSource', { account: sourceName })
                        : item.name.includes('.')
                          ? null
                          : t('shared.files', { count: item.count })}
                    </span>
                  </label>
                </td>
                {status.targets.map((x) => {
                  const st = x.states[i]
                  return (
                    <td
                      key={x.accountId}
                      className={cn(
                        'px-2 py-1.5 text-center font-mono text-[12px]',
                        st && STATE_CLASS[st]
                      )}
                    >
                      {st ? t(`shared.${st}`) : null}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {status && status.hooks.length > 0 && (
        <Alert variant="warning" className="text-[13px]">
          <TriangleAlertIcon aria-hidden />
          <AlertTitle className="line-clamp-none">
            {t('shared.hooksTitle', { count: status.hooks.length, account: sourceName })}
          </AlertTitle>
          {status.hooks.map((h) => (
            <div
              key={`${h.event} ${h.command}`}
              className="col-start-2 flex gap-2 font-mono text-[13px]"
            >
              <span className="text-faint">{h.event}</span>
              <span className="text-foreground">{h.command}</span>
            </div>
          ))}
          <AlertDescription className="mt-1 text-[13px]">
            {t('shared.hooksBody', { account: sourceName })}
          </AlertDescription>
        </Alert>
      )}
      {done !== null && (
        <p className="text-[13px] text-green">{t('shared.done', { count: done })}</p>
      )}
      <div className="flex items-center gap-2 text-[13px] text-faint">
        {status?.targets.length !== 0 && t('shared.backupNote')}
        <div className="ml-auto flex gap-1.5">
          {onClose && (
            <Button type="button" onClick={onClose} variant="outline">
              {t(done === null ? 'shared.cancel' : 'shared.close')}
            </Button>
          )}
          {/* With no other account chosen there is nothing to copy to. */}
          {targets.length > 0 && (
            <Button
              type="button"
              disabled={busy || !changes}
              onClick={() => void copy()}
              variant="secondary"
              className="whitespace-nowrap"
            >
              {t(busy ? 'shared.copying' : 'shared.copy', { count: targets.length })}
            </Button>
          )}
        </div>
      </div>
    </>
  )
}
