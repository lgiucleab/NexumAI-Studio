/**
 * Starts a compare: two accounts and one prompt. Start opens two new chats
 * side by side and sends the prompt to both (see `startCompare`).
 */
import { Button } from '@/components/ui/button'
import { ColumnsIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ContextMenuItem } from '../../components/ui/context-menu'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { cn } from '../../lib/cn'
import { Choice } from '../automations/Choice'
import { noRepo, useApp } from '../../stores/app'
import { useAccountLabel } from './useAccountLabel'

/** The accounts that aren't known to be signed out. */
function useUsable() {
  const accounts = useApp((s) => s.accounts)
  const status = useApp((s) => s.status)
  return accounts.filter((a) => {
    const st = status[a.id]
    return !(st && st !== 'unknown' && !st.signedIn)
  })
}

/** Compare in a chat's menu; greyed out, with the reason, until two accounts can answer. */
export function CompareItem({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation()
  const ready = useUsable().length >= 2
  return (
    <ContextMenuItem disabled={!ready} onSelect={onOpen}>
      <ColumnsIcon aria-hidden />
      {t(ready ? 'chatMenu.compare' : 'compare.needTwo')}
    </ContextMenuItem>
  )
}

/** Props: the project and the account chat A starts on; `onStarted` runs once both chats are open. */
type FormProps = {
  projectId: string
  accountId: string | undefined
  onStarted: () => void
  autoFocus?: boolean
}

/** The compare form: two accounts and one prompt (in the dialog and on the Compare page). */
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
  const first = usable.find((x) => x.id === accountId)?.id ?? usable[0]?.id ?? ''
  const [a, setA] = useState(first)
  const [b, setB] = useState(usable.find((x) => x.id !== first)?.id ?? '')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  // With one usable account there is no second one to pick.
  const same = !b || a === b

  /** Starts both chats; `onStarted` runs once they are open. */
  async function start() {
    if (!a || !b || same || !text.trim()) {
      return
    }
    setBusy(true)
    const ok = await startCompare(projectId, [a, b], text.trim())
    setBusy(false)
    if (ok) {
      onStarted()
    }
  }

  const picker = (title: string, value: string, set: (v: string) => void) => (
    <Choice
      label={title}
      value={value}
      options={usable.map((x) => ({ value: x.id, label: label(x) }))}
      onChange={set}
    />
  )

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        void start()
      }}
    >
      <div data-tour="compare-accounts" className="flex gap-3">
        {picker(t('compare.a'), a, setA)}
        {picker(t('compare.b'), b, setB)}
      </div>
      {same && (
        <p className="text-[13px] text-caution">
          {t(usable.length < 2 ? 'compare.needTwo' : 'compare.same')}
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
        {t(shared ? 'compare.noCopies' : 'compare.copies')}
      </p>
      <Button
        type="submit"
        disabled={busy || same || !a || !b || !text.trim()}
        size="sm"
        className="self-end"
      >
        {t(busy ? 'compare.starting' : 'compare.start')}
      </Button>
    </form>
  )
}

/** Props: the project and the account chat A starts on; `onClose` hides the dialog. */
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
