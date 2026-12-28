/**
 * Starts a compare: two to six agents, each an account and a model, and one prompt. Start opens a
 * new chat for each and sends the prompt to all (see `startCompare`).
 */
import { Button } from '@/components/ui/button'
import { ColumnsIcon, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ContextMenuItem } from '../../components/ui/context-menu'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { cn } from '../../lib/cn'
import { Choice } from '../automations/Choice'
import { noRepo, useApp, type CompareTarget } from '../../stores/app'
import { loadAllModels, modelsOf, useModels, useStars } from '../../stores/models'
import { displayModel } from '../chat/modelName'
import { useAccountLabel } from './useAccountLabel'

/** The CLI's own model, in a list whose values can't be empty. */
const DEFAULT = 'default'

/** The accounts that aren't known to be signed out. */
function useUsable() {
  const accounts = useApp((s) => s.accounts)
  const status = useApp((s) => s.status)
  return accounts.filter((a) => {
    const st = status[a.id]
    return !(st && st !== 'unknown' && !st.signedIn)
  })
}

/** Compare in a chat's menu; greyed out, with the reason, until an account can answer. */
export function CompareItem({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation()
  const ready = useUsable().length > 0
  return (
    <ContextMenuItem disabled={!ready} onSelect={onOpen}>
      <ColumnsIcon aria-hidden />
      {t(ready ? 'chatMenu.compare' : 'compare.needOne')}
    </ContextMenuItem>
  )
}

/** Props: the project and the account the first agent starts on; `onStarted` runs once the chats are open. */
type FormProps = {
  projectId: string
  accountId: string | undefined
  onStarted: () => void
  autoFocus?: boolean
}

/** The compare form: the agents and one prompt (in the dialog and on the Compare page). */
export function CompareForm({ projectId, accountId, onStarted, autoFocus = false }: FormProps) {
  const { t } = useTranslation()
  const startCompare = useApp((s) => s.startCompare)
  const refreshGit = useApp((s) => s.refreshGit)
  const shared = useApp((s) => noRepo(s, projectId))
  const label = useAccountLabel()
  // Says whether each gets a copy; the project may not be the open one.
  useEffect(() => void refreshGit({ projectId }), [refreshGit, projectId])
  // An account known to be signed out can't answer.
  const usable = useUsable()
  const lists = useModels()
  const stars = useStars()
  const modelsFor = (id: string) => {
    const client = usable.find((x) => x.id === id)?.client
    const { main, more } = client ? modelsOf(client, lists[id], stars) : { main: [], more: [] }
    return [null, ...main, ...more]
  }
  /** One more agent: an account not asked yet, else the first model not asked of the first one. */
  const another = (rows: CompareTarget[]): CompareTarget => {
    const free = usable.find((x) => !rows.some((r) => r.accountId === x.id))
    const accountId = free?.id ?? rows[0]?.accountId ?? ''
    const taken = rows.filter((r) => r.accountId === accountId).map((r) => r.model)
    return { accountId, model: modelsFor(accountId).find((m) => !taken.includes(m)) ?? null }
  }
  const [rows, setRows] = useState<CompareTarget[]>(() => {
    const first = {
      accountId: usable.find((x) => x.id === accountId)?.id ?? usable[0]?.id ?? '',
      model: null
    }
    return [first, another([first])]
  })
  // Without Git they share the files: two are the most.
  const most = shared ? 2 : 6
  const asked = rows.slice(0, most)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const same = new Set(asked.map((r) => `${r.accountId} ${r.model ?? ''}`)).size < asked.length
  const ready = usable.length > 0 && !same && !!text.trim()
  // What each account can answer with, as its CLI says now.
  const accounts = useRef(usable)
  useEffect(() => void loadAllModels(accounts.current), [])

  /** Starts the chats; `onStarted` runs once they are open. */
  async function start() {
    if (!ready) {
      return
    }
    setBusy(true)
    const ok = await startCompare(projectId, asked, text.trim())
    setBusy(false)
    if (ok) {
      onStarted()
    }
  }
  const change = (at: number, to: CompareTarget) => setRows(rows.map((r, i) => (i === at ? to : r)))

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        void start()
      }}
    >
      <div data-tour="compare-accounts" className="flex flex-col gap-2">
        {asked.map((r, i) => (
          // The rows have no identity of their own: their place is what the labels say.
          <div key={i} className="flex items-center gap-2">
            <Choice
              hideLabel
              label={t('compare.agent', { n: i + 1 })}
              value={r.accountId}
              options={usable.map((x) => ({ value: x.id, label: label(x) }))}
              onChange={(id) => change(i, { accountId: id, model: null })}
            />
            <Choice
              hideLabel
              label={t('compare.model', { n: i + 1 })}
              value={r.model ?? DEFAULT}
              options={modelsFor(r.accountId).map((m) => ({
                value: m ?? DEFAULT,
                label: displayModel(m)
              }))}
              onChange={(m) => change(i, { ...r, model: m === DEFAULT ? null : m })}
            />
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={asked.length <= 2}
              aria-label={t('compare.remove', { n: i + 1 })}
              onClick={() => setRows(asked.filter((_, at) => at !== i))}
            >
              <X aria-hidden />
            </Button>
          </div>
        ))}
        {asked.length < most && usable.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="self-start"
            onClick={() => setRows([...asked, another(asked)])}
          >
            <Plus aria-hidden />
            {t('compare.add')}
          </Button>
        )}
      </div>
      {(usable.length === 0 || same) && (
        <p className="text-[13px] text-caution">
          {t(usable.length === 0 ? 'compare.needOne' : 'compare.same')}
        </p>
      )}
      <label className="flex flex-col gap-1 text-[13px] text-muted-foreground">
        {t('compare.prompt')}
        <textarea
          data-tour="compare-prompt"
          autoFocus={autoFocus}
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('compare.placeholder')}
          className="resize-none rounded-md border border-input bg-background px-2 py-1.5 text-[14px] text-foreground outline-none focus:border-attention"
        />
      </label>
      <p className={cn('text-[12px]', shared ? 'text-caution' : 'text-muted-foreground')}>
        {t('compare.cost', { count: asked.length })}{' '}
        {t(shared ? 'compare.noCopies' : 'compare.copies')}
      </p>
      <Button type="submit" disabled={busy || !ready} size="sm" className="self-end">
        {t(busy ? 'compare.starting' : 'compare.start')}
      </Button>
    </form>
  )
}

/** Props: the project and the account the first agent starts on; `onClose` hides the dialog. */
type Props = { projectId: string; accountId: string | undefined; onClose: () => void }

/** The compare dialog. */
export function CompareDialog({ projectId, accountId, onClose }: Props) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t('compare.title')}</DialogTitle>
        <DialogDescription>{t('compare.body')}</DialogDescription>
        <CompareForm projectId={projectId} accountId={accountId} onStarted={onClose} autoFocus />
      </DialogContent>
    </Dialog>
  )
}
