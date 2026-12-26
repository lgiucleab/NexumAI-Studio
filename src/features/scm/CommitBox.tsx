/**
 * What changed, and saving it: the text (✦ has the chat's CLI write it), one main button for the
 * next step the branch needs, then "Save only" and the rest under "Other actions".
 * ⌘/Ctrl+Enter saves.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDownIcon, LoaderCircleIcon, SparklesIcon } from 'lucide-react'
import type { Session } from '../../lib/api'
import { pressed, useKeyText } from '../../lib/keyboard/shortcuts'
import { Button } from '../../components/ui/button'
import { Tip } from '../../components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { cn } from '../../lib/cn'
import type { MenuItem, Primary, ScmOp } from './decision'
import { actionLabel, busyText, hintText, reasonText } from './labels'

/** The text's box while it is on screen, and whether it was asked for before that. */
let box: HTMLTextAreaElement | null = null
let wanted = false

/** Puts the cursor in the commit text, now or as soon as the Changes panel has it. */
export function focusCommit() {
  wanted = !box
  box?.focus()
}

/** Props: the text, the chat (for ✦), the decision and the actions. */
type Props = {
  message: string
  setMessage: (text: string) => void
  session: Session | undefined
  /** How many files go in. */
  ticked: number
  /** With no text, saving has the chat write it. */
  canWrite: boolean
  /** Has the chat's CLI write the text; null when it could not. */
  write: () => Promise<string | null>
  upstream: string | null
  primary: Primary
  items: MenuItem[]
  busy: boolean
  act: (id: Primary['kind'] | MenuItem['id']) => void
  /** Undoes every change, after asking; none when there is nothing to undo. */
  onDiscardAll?: () => void
  /** The button's text, when the action's own doesn't say enough. */
  label?: string
}

/** The text, the button and the smaller actions. */
export function CommitBox({
  message,
  setMessage,
  session,
  ticked,
  canWrite,
  write,
  upstream,
  primary,
  items,
  busy,
  act,
  onDiscardAll,
  label
}: Props) {
  const { t } = useTranslation()
  const id = useId()
  const keys = useKeyText('commit')
  const [writing, setWriting] = useState(false)
  const name = session ? t(`clients.${session.client}`) : ''
  const why = !session
    ? null
    : ticked === 0
      ? t('scm.generateNoStaged')
      : message.trim() !== ''
        ? t('scm.generateClear')
        : session.status === 'running'
          ? t('scm.generateBusy')
          : null
  const canSave =
    ticked > 0 && !busy && primary.reason !== 'conflicts' && (message.trim() !== '' || canWrite)
  const running = busyText(t, primary)
  return (
    <div className="mx-3 my-2 flex flex-none flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] text-muted-foreground">
        {t('scm.message')}
      </label>
      <div className="relative">
        <textarea
          id={id}
          ref={(el) => {
            box = el
            if (el && wanted) {
              wanted = false
              el.focus()
            }
          }}
          placeholder={canWrite ? t('scm.messageHint', { name }) : t('scm.messageEmpty')}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (pressed('commit', e.nativeEvent) && canSave) {
              e.preventDefault()
              act('commit')
            }
          }}
          rows={Math.min(12, Math.max(2, message.split('\n').length))}
          className="w-full resize-none rounded-lg border border-input bg-transparent py-2 pr-9 pl-2.5 text-[13px] text-foreground outline-none placeholder:text-faint focus:border-attention"
        />
        {session && (
          <Tip label={writing ? t('scm.generating') : (why ?? t('scm.generate', { name }))}>
            {/* A span keeps the tooltip on a disabled button. */}
            <span className="absolute top-1.5 right-1.5" tabIndex={why ? 0 : -1}>
              <button
                type="button"
                aria-label={t('scm.generate', { name })}
                disabled={!!why || writing || busy}
                onClick={() => {
                  setWriting(true)
                  void write()
                    .then((text) => text && setMessage(text))
                    .finally(() => setWriting(false))
                }}
                className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-default hover:text-foreground disabled:opacity-40"
              >
                {writing ? (
                  <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
                ) : (
                  <SparklesIcon aria-hidden className="size-3.5" />
                )}
              </button>
            </span>
          </Tip>
        )}
      </div>
      <Tip label={reasonText(t, primary, upstream)}>
        <span className="flex" tabIndex={primary.disabled ? 0 : -1}>
          <Button
            type="button"
            size="sm"
            disabled={primary.disabled}
            onClick={() => act(primary.kind)}
            className="min-w-0 flex-1"
          >
            {running && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            <span className="truncate">{running ?? label ?? actionLabel(t, primary.kind)}</span>
          </Button>
        </span>
      </Tip>
      {(primary.kind === 'commitPush' || items.length > 0) && (
        <div className="flex gap-1.5">
          {primary.kind === 'commitPush' && (
            <Tip label={[t('scm.reason.commitStaged'), keys].filter(Boolean).join('\n')}>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={!canSave}
                onClick={() => act('commit')}
              >
                {t('scm.saveOnly')}
              </Button>
            </Tip>
          )}
          {items.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="xs" disabled={busy}>
                  {t('scm.other')}
                  <ChevronDownIcon aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-56">
                {items.map((item, i) => (
                  <MenuRow
                    key={item.id}
                    item={item}
                    act={act}
                    // Create PR isn't listed when it is the button.
                    apart={
                      item.id === 'forcePush' ||
                      (item.id.startsWith('createPr') && items[i - 1]?.id !== 'createPr')
                    }
                  />
                ))}
                {onDiscardAll && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-red-text" onSelect={onDiscardAll}>
                      {t('scm.discardAll')}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
    </div>
  )
}

/** One menu row; the pull request rows, and Force Push and Fetch, sit under a separator. */
function MenuRow({
  item,
  act,
  apart
}: {
  item: MenuItem
  act: (id: ScmOp | MenuItem['id']) => void
  apart: boolean
}) {
  const { t } = useTranslation()
  return (
    <>
      {apart && <DropdownMenuSeparator />}
      <DropdownMenuItem disabled={item.disabled} onSelect={() => act(item.id)}>
        <span className={cn(item.id === 'forcePush' && !item.disabled && 'text-red-text')}>
          {actionLabel(t, item.id)}
        </span>
        {item.hint && <DropdownMenuShortcut>{hintText(t, item.hint)}</DropdownMenuShortcut>}
      </DropdownMenuItem>
    </>
  )
}
