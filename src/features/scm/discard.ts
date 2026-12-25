/**
 * What is asked before changes are undone, by what is thrown away (Orca's cases): one file, a new
 * one, a deleted one, or many.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { TFunction } from 'i18next'
import type { ChangedFile } from '../../lib/api'
import type { Confirm } from './ConfirmDialog'
import { nameOf } from './rows'

/** The question for `files`; `name` is the row's: a file's, a folder's, or empty for all. */
export function discardConfirm(
  t: TFunction,
  files: ChangedFile[],
  name: string,
  run: () => void
): Confirm {
  const base = { cancel: t('scm.discardDialog.cancel'), danger: true, run }
  const allUntracked = files.every((f) => f.work === '?')
  if (files.length === 1 && name === nameOf(files[0].path)) {
    const f = files[0]
    const one = { ...base, detail: f.path }
    if (f.work === '?') {
      return {
        ...one,
        title: t('scm.discardDialog.untracked', { name }),
        text: t('scm.discardDialog.untrackedText'),
        confirm: t('scm.discardDialog.delete')
      }
    }
    if (f.work === 'D') {
      return {
        ...one,
        title: t('scm.discardDialog.deleted', { name }),
        text: t('scm.discardDialog.deletedText'),
        confirm: t('scm.discardDialog.restore')
      }
    }
    return {
      ...one,
      title: t('scm.discardDialog.file', { name }),
      text: t('scm.discardDialog.fileText'),
      confirm: t('scm.discardDialog.discard')
    }
  }
  return {
    ...base,
    title:
      allUntracked && name
        ? t('scm.discardDialog.folderUntracked', { name })
        : t('scm.discardDialog.all'),
    text: t('scm.discardDialog.allText', { count: files.length }),
    confirm: t(allUntracked ? 'scm.discardDialog.delete' : 'scm.discardDialog.discard')
  }
}
