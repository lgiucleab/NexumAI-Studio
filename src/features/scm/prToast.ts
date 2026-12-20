/** The "pull request opened" toast (spec 2.5): the PR's number, and View opens it. */
import { toast } from 'sonner'
import i18n from '../../i18n'
import { openLink } from '../../lib/api'

/** Confirms a new PR at `url`; its number comes from the URL's last `/<n>` when there is one. */
export function toastPrOpened(url: string): void {
  const n = /\/(\d+)\/?$/.exec(url)?.[1]
  toast.success(n ? i18n.t('toast.prOpened', { n }) : i18n.t('toast.prOpenedNoNumber'), {
    action: { label: i18n.t('toast.view'), onClick: () => void openLink(url) }
  })
}
