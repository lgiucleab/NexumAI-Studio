/** A notification in the corner of the app, for while it is in front. */
import { toast } from 'sonner'
import i18n from '../../i18n'
import { useApp } from '../../stores/app'
import { tabKey, type TabContent } from '../../stores/layout'

/** What it says, and the tab its button opens (none: no button). */
export type Note = { title: string; body: string; tab?: TabContent }

/** How long one stays (ms): long enough to finish a sentence first. */
const STAYS = 10_000

/** Shows one; a newer one about the same tab takes its place. */
export function showNote({ title, body, tab }: Note): void {
  toast.message(title, {
    id: tab && `note:${tabKey(tab)}`,
    description: body,
    duration: STAYS,
    closeButton: true,
    action: tab && {
      label: i18n.t(tab.kind === 'session' ? 'notify.openChat' : 'notify.openTerminal'),
      onClick: () => void useApp.getState().open(tab)
    }
  })
}
