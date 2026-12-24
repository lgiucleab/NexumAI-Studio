/**
 * The chat's header: CLI badge, "project › title" breadcrumb, account and branch chips, and the
 * Chat/CLI switch when the chat is a saved session, plus actions (Compare). It
 * leaves room for the fixed window buttons (WindowButtons) that sit over its
 * ends while the sidebar or the right panel is hidden.
 */
import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import { BranchIcon } from '../../components/icons'
import { Button } from '../../components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import type { Account, ClientKind } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useSidebar } from '../../stores/sidebar'
import { cn } from '../../lib/cn'
import { isMac } from '../../lib/platform'
import { AccountListBox } from '../accounts/AccountListBox'
import { accountMark, markColor } from '../accounts/mark'
import type { SwitchTarget } from './switchTargets'

/** Props: what the header shows. */
type Props = {
  client: ClientKind
  /** Project name for the breadcrumb; empty when the session has no project. */
  projectName: string
  title: string
  account: Account | undefined
  branch: string | null
  /** The Chat/CLI switch, or null for a draft. */
  viewSwitch: ReactNode
  /** Buttons before the switch (Compare). */
  actions?: ReactNode
  /** Accounts the chip offers; with more than one the chip opens a list box. */
  targets?: SwitchTarget[]
  /** Moves the chat to the picked account; absent while that can't happen (mid-reply). */
  onSwitch?: (accountId: string) => void
}

/** The header bar, as tall as the app header row. */
export function ChatHeader({
  client,
  projectName,
  title,
  account,
  branch,
  viewSwitch,
  actions,
  targets,
  onSwitch
}: Props) {
  const { t } = useTranslation()
  const collapsed = useSidebar((s) => s.collapsed)
  const panelHidden = useApp((s) => !s.rightPanel)
  return (
    <header
      // With the sidebar hidden this row is the window's top edge: it drags the window and,
      // on macOS, leaves room for the traffic lights.
      data-tauri-drag-region={collapsed || undefined}
      className={cn(
        'flex h-app-header flex-none items-center gap-2.5 border-b border-border px-3.5 whitespace-nowrap',
        // Room for the fixed sidebar button (and the traffic lights).
        collapsed && (isMac ? 'pl-[120px]' : 'pl-[48px]'),
        panelHidden && 'pr-[calc(var(--wc)+3rem)]'
      )}
    >
      <ClientBadge client={client} />
      <nav aria-label={t('chat.breadcrumbs')} className="min-w-0">
        <ol className="flex min-w-0 items-center gap-1.5">
          {projectName ? (
            <li className="flex max-w-48 min-w-0 shrink-[2] items-center gap-1.5">
              <span className="block truncate text-muted-foreground">{projectName}</span>
              <ChevronRight aria-hidden className="size-3 flex-none text-muted-foreground" />
            </li>
          ) : null}
          <li className="min-w-0">
            <span aria-current="page" className="block truncate font-medium text-foreground">
              {title}
            </span>
          </li>
        </ol>
      </nav>
      {account &&
        (targets && targets.length > 1 ? (
          // The account chip opens the accounts list box; a pick hands the chat off.
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                aria-label={t('chat.switchTitle')}
                className="h-6 gap-1.5 px-2 font-mono text-[13px] text-muted-foreground"
              >
                <span style={{ color: markColor(account.color) }}>{accountMark(account)}</span>
                {account.name}
                <ChevronDown aria-hidden size={12} />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-1">
              <AccountListBox targets={targets} onSelect={onSwitch} />
            </PopoverContent>
          </Popover>
        ) : (
          <span className="flex items-center gap-1.5 rounded-md border border-input px-2 py-px font-mono text-[13px] text-muted-foreground">
            <span style={{ color: markColor(account.color) }}>{accountMark(account)}</span>
            {account.name}
          </span>
        ))}
      {branch && (
        <span className="flex items-center gap-1 rounded-md border border-input px-2 py-px font-mono text-[13px] text-muted-foreground">
          <BranchIcon width="11" height="11" />
          {branch}
        </span>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        {actions}
        {viewSwitch}
      </div>
    </header>
  )
}
