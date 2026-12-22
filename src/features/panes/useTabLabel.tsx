/** What a tab is called, with its icon and its kind in words. */
import {
  FileTextIcon,
  GitGraphIcon,
  GitPullRequestIcon,
  GlobeIcon,
  LoaderCircleIcon,
  PlayIcon,
  SquareTerminalIcon,
  TriangleAlertIcon,
  XCircleIcon
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import { commandName, findSession, shownAddress, useApp } from '../../stores/app'
import type { TabContent } from '../../stores/layout'
import { useCreating } from '../../stores/creating'
import { useHooks } from '../../stores/hooks'

/** A tab's name, its icon, and what kind of thing it is (for the hover card). */
export function useTabLabel(c: TabContent): { label: string; icon: ReactNode; kind: string } {
  const { t } = useTranslation()
  const session = useApp((s) => (c.kind === 'session' ? findSession(s, c.id) : undefined))
  const command = useApp((s) => {
    const saved =
      c.kind === 'command' &&
      Object.values(s.commands)
        .flat()
        .find((x) => x.id === c.id)
    return saved ? commandName(saved) : ''
  })
  const typed = useApp((s) =>
    c.kind === 'terminal'
      ? Object.values(s.terminalsByProject)
          .flat()
          .find((x) => x.id === c.id)?.name
      : undefined
  )
  const address = useApp((s) =>
    c.kind === 'browser' ? shownAddress(s, s.activeProject ?? '', c.url) : null
  )
  const setup = useHooks((s) => (c.kind === 'setup' ? s.setup[c.id]?.state : undefined))
  const making = useCreating((s) => (c.kind === 'creating' ? s.list[c.id] : undefined))
  const small = { width: 13, height: 13, 'aria-hidden': true, className: 'flex-none text-faint' }
  switch (c.kind) {
    case 'session':
      return {
        label: session?.title ?? '',
        icon: session ? <ClientBadge client={session.client} size={14} /> : null,
        kind: session ? t(`clients.${session.client}`) : ''
      }
    case 'draft':
      return { label: t('chat.newSession'), icon: null, kind: t('chat.newSession') }
    case 'creating':
      return {
        label: making?.request.title ?? '',
        icon: making?.error ? (
          <TriangleAlertIcon {...small} className="flex-none text-destructive" />
        ) : (
          <LoaderCircleIcon {...small} className="flex-none animate-spin text-primary" />
        ),
        kind: t(making?.error ? 'creating.stopped' : 'creating.working')
      }
    case 'terminal':
      return {
        label: typed ?? t('panes.terminal'),
        icon: <SquareTerminalIcon {...small} />,
        kind: t('panes.terminal')
      }
    case 'command':
      return { label: command, icon: <PlayIcon {...small} />, kind: t('panes.terminal') }
    case 'setup':
      // A spinner while setup runs, a red ✕ once it failed.
      return {
        label: t('hooks.setupTab'),
        icon:
          setup === 'running' ? (
            <LoaderCircleIcon {...small} className="flex-none animate-spin text-primary" />
          ) : setup === 'failed' ? (
            <XCircleIcon {...small} className="flex-none text-destructive" />
          ) : (
            <SquareTerminalIcon {...small} />
          ),
        kind: t('hooks.setupTab')
      }
    case 'browser': {
      let host = ''
      try {
        host = address ? new URL(address).host : ''
      } catch {
        // Not a URL yet: the tab's generic name stands.
      }
      return {
        label: c.title || host || t('changes.browser'),
        icon: <GlobeIcon {...small} />,
        kind: t('changes.browser')
      }
    }
    case 'graph':
      return { label: t('graph.title'), icon: <GitGraphIcon {...small} />, kind: t('graph.title') }
    case 'pr':
      return {
        label: t('scm.pr.link', { n: c.number }),
        icon: <GitPullRequestIcon {...small} />,
        kind: t('pr.title')
      }
    case 'preview': {
      const name = c.path.split('/').pop() ?? c.path
      return {
        label: c.markdown ? t('changes.previewOf', { name }) : name,
        icon: <FileTextIcon {...small} />,
        kind: t('tabs.file')
      }
    }
  }
}
