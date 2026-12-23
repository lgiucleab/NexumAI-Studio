/** Error and success toasts for the whole app (sonner); the error bar's replacement. */
import { toast } from 'sonner'
import i18n from '../i18n'
import type { ApiError } from './api'

/** Codes whose backend message (git's or a CLI's own words) is shown under the title. */
const RAW_MESSAGE = new Set([
  'git.failed',
  'market.cli_failed',
  'market.catalog_failed',
  'shared.copy_failed',
  'file.failed',
  'update.failed',
  'hooks.archive_failed',
  'ssh.machine',
  'ssh.machine_left',
  'mcp.failed',
  'issues.refused',
  'issues.offline'
])

/** A failure in one line of text: the tool's own words where they say more, else its translation. */
export function errorText(error: ApiError): string {
  if (RAW_MESSAGE.has(error.code) && error.message) {
    return error.message
  }
  return i18n.t(i18n.exists(`errors.${error.code}`) ? `errors.${error.code}` : 'errors.unknown')
}

/**
 * Shows a failed action, translated by its code. It stays until closed, and the code is its id,
 * so the same failure twice shows one toast instead of a pile.
 */
export function toastError(error: ApiError): void {
  const key = i18n.exists(`errors.${error.code}`) ? `errors.${error.code}` : 'errors.unknown'
  toast.error(i18n.t(key), {
    id: error.code,
    // The tool's own words are the useful part of a failure, and only the backend has them.
    description: RAW_MESSAGE.has(error.code) && error.message ? error.message : undefined,
    duration: Infinity,
    closeButton: true
  })
}

/** How many paths the left-out toast names. */
const NAMED = 5

/** Says which listed paths a new worktree did not get (too big to copy, or the copy failed). */
export function toastLeftOut(paths: string[]): void {
  const more = paths.length > NAMED ? ` +${paths.length - NAMED}` : ''
  toast.warning(i18n.t('hooks.leftOut.title'), {
    description: i18n.t('hooks.leftOut.body', { paths: paths.slice(0, NAMED).join(', ') + more }),
    duration: Infinity,
    closeButton: true
  })
}

/** Copies text and confirms it with a short "Copied" toast. */
export async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text)
  toast.success(i18n.t('toast.copied'))
}
