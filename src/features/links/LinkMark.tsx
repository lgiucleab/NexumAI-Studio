/**
 * A linked issue or pull request as shown (Phase 4 §6.1.5): the draft's removable chip, the
 * mark on a chat's row, and the chat menu's items.
 */
import { useTranslation } from 'react-i18next'
import {
  CircleDotIcon,
  DiamondIcon,
  ExternalLinkIcon,
  GitPullRequestIcon,
  LinkIcon,
  UnlinkIcon,
  XIcon
} from 'lucide-react'
import { ContextMenuItem } from '../../components/ui/context-menu'
import { openLink, type Session } from '../../lib/api'
import type { DraftLink } from '../../stores/app'
import { useApp } from '../../stores/app'
import { NameDialog } from '../sidebar/NameDialog'
import { parseLink, type IssueLink } from './links'

const ICONS = { issue: CircleDotIcon, pr: GitPullRequestIcon, ticket: DiamondIcon }

/** Its icon and number. */
function Label({ link }: { link: IssueLink }) {
  const Icon = ICONS[link.kind]
  return (
    <>
      <Icon aria-hidden size={12} className="flex-none text-green" />
      <span className="font-mono text-[12px]">{link.label}</span>
    </>
  )
}

/** The chip above a draft's text, with its title once known. */
export function LinkChip({ link, onRemove }: { link: DraftLink; onRemove: () => void }) {
  const { t } = useTranslation()
  const parsed = parseLink(link.url)
  if (!parsed) {
    return null
  }
  return (
    <div className="flex pb-1.5">
      <span
        title={link.url}
        className="flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-input bg-surface pl-2 text-[13px]"
      >
        <Label link={parsed} />
        {link.title && <span className="truncate">{link.title}</span>}
        <button
          type="button"
          aria-label={t('links.remove')}
          onClick={onRemove}
          className="grid size-7 flex-none place-items-center text-faint hover:text-foreground"
        >
          <XIcon aria-hidden size={12} />
        </button>
      </span>
    </div>
  )
}

/** The mark on a chat's row: a click opens the page (from the keyboard: the chat menu's item). */
export function LinkMark({ url }: { url: string }) {
  const parsed = parseLink(url)
  return (
    parsed && (
      <span
        title={url}
        onClick={(e) => {
          e.stopPropagation()
          void openLink(url)
        }}
        className="ml-auto flex flex-none items-center gap-1 rounded px-1 hover:bg-default hover:text-foreground"
      >
        <Label link={parsed} />
      </span>
    )
  )
}

/** The chat menu's items: open the page, link or change it, unlink. */
export function LinkItems({ session, onEdit }: { session: Session; onEdit: () => void }) {
  const { t } = useTranslation()
  const { link } = session
  const label = link ? parseLink(link)?.label : undefined
  return (
    <>
      {link && (
        <ContextMenuItem onSelect={() => void openLink(link)}>
          <ExternalLinkIcon aria-hidden />
          {t('links.open', { label: label ?? link })}
        </ContextMenuItem>
      )}
      <ContextMenuItem onSelect={onEdit}>
        <LinkIcon aria-hidden />
        {link ? t('links.change') : t('links.link')}
      </ContextMenuItem>
      {link && (
        <ContextMenuItem
          onSelect={() => void useApp.getState().updateSession(session.id, { link: null })}
        >
          <UnlinkIcon aria-hidden />
          {t('links.unlink')}
        </ContextMenuItem>
      )}
    </>
  )
}

/** Asks for the address to link a chat to. */
export function LinkDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <NameDialog
      title={t('links.title')}
      initial={session.link ?? ''}
      check={(text) => (parseLink(text) ? null : t('links.bad'))}
      onSave={(link) => void useApp.getState().updateSession(session.id, { link })}
      onClose={onClose}
    />
  )
}
