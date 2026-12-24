/**
 * The commit box (Orca's): the message with ✦ inside it (writes the message
 * with the chat's CLI), and one split button whose action adapts to the
 * branch's state, with the rest in its chevron menu. ⌘/Ctrl+Enter commits.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CloudUploadIcon,
  GitPullRequestArrowIcon,
  LoaderCircleIcon,
  PlusIcon,
  SparklesIcon
} from 'lucide-react'
import type { Session } from '../../lib/api'
import { pressed, useKeyText } from '../../lib/keyboard/shortcuts'
import { useApp } from '../../stores/app'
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
import { actionLabel, hintText, reasonText } from './labels'

/** An icon per button action. */
const ICONS: Record<ScmOp, React.ReactNode> = {
  commit: <CheckIcon />,
  stage: <PlusIcon />,
  publish: <CloudUploadIcon />,
  push: <ArrowUpIcon />,
  pull: <ArrowDownIcon />,
  sync: <ArrowUpDownIcon />,
  forcePush: <ArrowUpIcon />,
  createPr: <GitPullRequestArrowIcon />,
  fastForward: <ArrowDownIcon />,
  fetch: <ArrowDownIcon />
}

/** Props: the message, the chat (for ✦), the decision and the actions. */
type Props = {
  message: string
  setMessage: (text: string) => void
  session: Session | undefined
  staged: number
  upstream: string | null
  primary: Primary
  items: MenuItem[]
  busy: boolean
  act: (id: ScmOp | MenuItem['id']) => void
  /** The button's text, when the action's own doesn't say enough. */
  label?: string
  /** The repository the message is for, in a folder that holds several. */
  repo?: string
}

/** Message, ✦ and the split button. */
export function CommitBox({
  message,
  setMessage,
  session,
  staged,
  upstream,
  primary,
  items,
  busy,
  act,
  label,
  repo
}: Props) {
  const { t } = useTranslation()
  const keys = useKeyText('commit')
  const field = keys ? t('scm.message', { keys }) : t('scm.messagePlain')
  const writeMessage = useApp((s) => s.writeMessage)
  const [writing, setWriting] = useState(false)
  const why = !session
    ? null
    : staged === 0
      ? t('scm.generateNoStaged')
      : message.trim() !== ''
        ? t('scm.generateClear')
        : session.status === 'running'
          ? t('scm.generateBusy')
          : null
  const generateLabel = session ? t('scm.generate', { name: t(`clients.${session.client}`) }) : ''
  const reason = reasonText(t, primary, upstream)
  return (
    <div className="mx-3 my-1.5 flex flex-col gap-1.5">
      <div className="relative">
        <textarea
          aria-label={field}
          placeholder={field}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (
              pressed('commit', e.nativeEvent) &&
              primary.kind === 'commit' &&
              !primary.disabled
            ) {
              e.preventDefault()
              act('commit')
            }
          }}
          rows={Math.min(12, Math.max(2, message.split('\n').length))}
          className="w-full resize-none rounded-lg border border-input bg-transparent py-2 pr-8 pl-2.5 text-[13.5px] text-foreground outline-none placeholder:text-faint focus:border-attention"
        />
        {session && (
          <Tip label={writing ? t('scm.generating') : (why ?? generateLabel)}>
            {/* A span keeps the tooltip on a disabled button. */}
            <span className="absolute top-1.5 right-1.5" tabIndex={why ? 0 : -1}>
              <button
                type="button"
                aria-label={generateLabel}
                disabled={!!why || writing}
                onClick={() => {
                  setWriting(true)
                  void writeMessage(session.id, repo)
                    .then((text) => text && setMessage(text))
                    .finally(() => setWriting(false))
                }}
                className="rounded p-1 text-muted-foreground hover:bg-default hover:text-foreground disabled:opacity-40"
              >
                {writing ? (
                  <LoaderCircleIcon className="size-3.5 animate-spin" />
                ) : (
                  <SparklesIcon className="size-3.5" />
                )}
              </button>
            </span>
          </Tip>
        )}
      </div>
      <div className="flex">
        <Tip label={reason}>
          <span className="flex flex-1" tabIndex={primary.disabled ? 0 : -1}>
            <button
              type="button"
              disabled={primary.disabled}
              onClick={() => act(primary.kind)}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 rounded-l-[7px] bg-primary px-2.5 py-1 text-[13px] font-semibold text-primary-foreground disabled:opacity-40 [&_svg]:size-3.5',
                items.length === 0 && 'rounded-r-[7px]'
              )}
            >
              {primary.reason === 'inProgress' || primary.reason === 'committing' ? (
                <LoaderCircleIcon className="animate-spin" />
              ) : (
                ICONS[primary.kind]
              )}
              {label ?? actionLabel(t, primary.kind)}
            </button>
          </span>
        </Tip>
        {items.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t('scm.more')}
              disabled={busy}
              className="rounded-r-[7px] border-l border-primary-foreground/25 bg-primary px-1.5 text-primary-foreground disabled:opacity-40"
            >
              <ChevronDownIcon className="size-3.5" />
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
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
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
  act: (id: MenuItem['id']) => void
  apart: boolean
}) {
  const { t } = useTranslation()
  return (
    <>
      {apart && <DropdownMenuSeparator />}
      <DropdownMenuItem disabled={item.disabled} onSelect={() => act(item.id)}>
        <span className={cn(item.id === 'forcePush' && !item.disabled && 'text-red')}>
          {actionLabel(t, item.id)}
        </span>
        {item.hint && <DropdownMenuShortcut>{hintText(t, item.hint)}</DropdownMenuShortcut>}
      </DropdownMenuItem>
    </>
  )
}
