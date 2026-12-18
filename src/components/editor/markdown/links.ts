/**
 * Link clicks inside a Markdown view or preview: web and mail links open in the user's browser,
 * `#heading` links scroll within the document, and nothing else navigates the app's window.
 */
import type { MouseEvent } from 'react'
import { openLink } from '../../../lib/api'

/** Routes a click on (or inside) a link in the Markdown document under `event.currentTarget`. */
export function onLinkClick(event: MouseEvent<HTMLElement>): void {
  const link = (event.target as HTMLElement).closest('a')
  if (!link) {
    return
  }
  event.preventDefault()
  const href = link.getAttribute('href') ?? ''
  if (/^(https?|mailto):/i.test(href)) {
    void openLink(href)
  } else if (href.startsWith('#') && href.length > 1) {
    const id = decodeURIComponent(href.slice(1))
    event.currentTarget.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView()
  }
}
