/** The composer's link handling for a project's draft (Phase 4 §6.1.5). */
import { linkTitleOf } from '../../lib/api'
import { draftParts, useApp, type Draft, type DraftLink } from '../../stores/app'
import { parseLink } from './links'

/** What the composer needs: the project's link, taking a pasted one, and removing it. */
export function draftLink(projectId: string, draft: Draft) {
  const current = draftParts(draft, projectId).link
  const set = (link: DraftLink | null) => void useApp.getState().setOptions(null, { link })
  return {
    current,
    onPaste(text: string): boolean {
      const found = current ? null : parseLink(text)
      if (!found) {
        return false
      }
      const link = { projectId, url: found.url, title: found.title }
      set(link)
      if (!found.title && found.kind !== 'ticket') {
        // Without gh or glab the number has to do.
        linkTitleOf(projectId, found.url)
          .then((title) => {
            const now = useApp.getState().draft.link
            if (title && now?.projectId === projectId && now.url === found.url) {
              set({ ...link, title })
            }
          })
          .catch(() => {})
      }
      return true
    },
    onRemove: () => set(null)
  }
}
