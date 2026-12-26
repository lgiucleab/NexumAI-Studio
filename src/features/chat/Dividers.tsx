/** The lines across a chat that say what happened there, such as a stay in the terminal view. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ClientKind } from '../../lib/api'
import type { Item } from './transcript'

/** A line across the chat that says what happened there. */
export function Divider({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 text-[13px] text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
      {children}
    </div>
  )
}

/** When it began and ended; with the days, when they differ. */
function spanTimes(language: string, from: number, to: number) {
  const sameDay = new Date(from).toDateString() === new Date(to).toDateString()
  const format = new Intl.DateTimeFormat(language, {
    timeStyle: 'short',
    ...(sameDay ? {} : { dateStyle: 'medium' })
  })
  return { from: format.format(from), to: format.format(to) }
}

/** The stay in the terminal view: from when to when, and whether its talk is missing here. */
export function TerminalDivider({
  view,
  client
}: {
  view: Extract<Item, { kind: 'cliView' }>
  client: ClientKind
}) {
  const { t, i18n } = useTranslation()
  return (
    <div className="flex flex-col gap-1 text-center text-[13px] text-faint">
      <Divider>
        {view.to === null
          ? t('chat.cliDivider')
          : t('chat.terminal.divider', spanTimes(i18n.language, view.from, view.to))}
      </Divider>
      {view.missing && (
        <p>
          {view.missing.remembered
            ? t('chat.terminal.remembered', { name: t(`clients.${client}`) })
            : t('chat.terminal.missing')}
        </p>
      )}
    </div>
  )
}
