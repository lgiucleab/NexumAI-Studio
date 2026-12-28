/** Settings → Chat → "Import chats": brings in chats had with Claude Code or Codex outside the app. */
import { Fragment, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../components/ui/button'
import { Checkbox } from '../../../components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '../../../components/ui/dialog'
import * as api from '../../../lib/api'
import { useApp } from '../../../stores/app'
import { toastError } from '../../../lib/toast'
import { useSync } from '../../../stores/sync'
import { SettingRow } from '../rows'

/** Rows shown before "Show N more". */
const FIRST = 20

/** The row with its button. */
export function ImportChats() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <SettingRow
      id="importChats"
      title={t('settings.chat.import.title')}
      description={t('settings.chat.import.description')}
    >
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {t('settings.chat.import.open')}
      </Button>
      {open && <ImportDialog onClose={() => setOpen(false)} />}
    </SettingRow>
  )
}

/** The chats found, by folder; none is checked at first. */
function ImportDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const [chats, setChats] = useState<api.OldChat[] | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [all, setAll] = useState(false)
  const [done, setDone] = useState<number | null>(null)
  const projects = useApp((s) => s.projects)
  const synced = useSync((s) => !!s.status?.signedIn && s.status.deviceReady)
  useEffect(() => {
    api.importScan().then(setChats, (e: api.ApiError) => {
      toastError(e)
      onClose()
    })
    // Once: the dialog is closed and opened again for another look.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' })
  const shown = all ? (chats ?? []) : (chats ?? []).slice(0, FIRST)
  const folders = [...new Set(shown.map((c) => c.folder))]
  const nameOf = (c: api.OldChat) => projects.find((p) => p.id === c.projectId)?.name

  /** Brings the checked ones in, one after the other; stops at the first that fails. */
  const run = async () => {
    const list = (chats ?? []).filter((c) => picked.includes(c.id))
    let n = 0
    try {
      for (const c of list) {
        setDone(n)
        await api.importChat(c.accountId, c.id)
        n += 1
      }
    } catch (e) {
      toastError(e as api.ApiError)
    }
    await useApp.getState().reloadProjects()
    if (n > 0) {
      toast.success(t('settings.chat.import.done', { count: n }))
    }
    onClose()
  }

  return (
    <Dialog open onOpenChange={(o) => !o && done === null && onClose()}>
      <DialogContent>
        <DialogTitle>{t('settings.chat.import.title')}</DialogTitle>
        <DialogDescription aria-live="polite">
          {!chats
            ? t('settings.chat.import.looking')
            : chats.length === 0
              ? t('settings.chat.import.none')
              : t('settings.chat.import.found', { count: chats.length })}
        </DialogDescription>
        <div className="-mx-2 max-h-[45vh] overflow-y-auto">
          {folders.map((folder) => {
            const rows = shown.filter((c) => c.folder === folder)
            const name = nameOf(rows[0])
            return (
              <Fragment key={folder}>
                <h3 className="truncate px-2 pt-3 pb-1 text-[13px] font-medium text-muted-foreground">
                  {name ?? folder}{' '}
                  {!name && (
                    <span className="font-normal">{t('settings.chat.import.newProject')}</span>
                  )}
                </h3>
                {rows.map((c) => (
                  <label
                    key={c.id}
                    className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[14px] hover:bg-default"
                  >
                    <Checkbox
                      aria-label={c.title}
                      checked={picked.includes(c.id)}
                      disabled={done !== null}
                      onCheckedChange={(on) =>
                        setPicked(on ? [...picked, c.id] : picked.filter((id) => id !== c.id))
                      }
                    />
                    <span className="truncate">{c.title}</span>
                    <span className="ml-auto flex-none text-[13px] text-muted-foreground">
                      {[t(`clients.${c.client}`), day.format(c.at)].join(', ')}
                    </span>
                  </label>
                ))}
              </Fragment>
            )
          })}
          {chats && chats.length > shown.length && (
            <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
              {t('settings.chat.import.more', { n: chats.length - shown.length })}
            </Button>
          )}
        </div>
        {synced && !!chats?.length && (
          <p className="text-[13px] text-muted-foreground">{t('settings.chat.import.sync')}</p>
        )}
        <DialogFooter>
          <Button size="sm" variant="ghost" disabled={done !== null} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            size="sm"
            disabled={picked.length === 0 || done !== null}
            onClick={() => void run()}
          >
            {done === null
              ? t('settings.chat.import.go', { n: picked.length || '' }).trim()
              : t('settings.chat.import.going', { n: done + 1, of: picked.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
