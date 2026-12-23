/**
 * Copies cookies into a Browser profile from the user's Chrome or a cookie file (Phase 4
 * §6.6.7): only the sites they pick, with nothing picked for them. It never sees a cookie,
 * only site names and counts.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../components/ui/select'
import {
  browserImportFile,
  browserImportSites,
  browserImportSources,
  type ApiError,
  type BrowserProfile,
  type ChromeProfile,
  type ImportSite
} from '../../lib/api'
import { isMac } from '../../lib/platform'
import { errorText } from '../../lib/toast'
import { importCookies, profileName } from './profiles'

/** The most sites listed at once; a search finds the rest. */
const SHOWN = 200

/** The sites to pick from: of the Chrome profile in folder `dir`, or of a file. */
type From = { dir: string } | { file: string }

/** The dialog that imports into `profile`, open while mounted. */
export function ImportDialog(props: { profile: BrowserProfile; onClose: () => void }) {
  const { profile, onClose } = props
  const { t } = useTranslation()
  const [chrome, setChrome] = useState<ChromeProfile[] | null>(null)
  const [from, setFrom] = useState<From | null>(null)
  const [sites, setSites] = useState<ImportSite[] | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dir = from && 'dir' in from ? from.dir : null

  useEffect(() => {
    browserImportSources().then(
      (list) => {
        setChrome(list)
        // Unless a file was picked in the meantime.
        setFrom((now) => now ?? (list[0] ? { dir: list[0].dir } : null))
      },
      (e: ApiError) => setError(errorText(e))
    )
  }, [])

  useEffect(() => {
    if (dir === null) {
      return
    }
    let current = true
    browserImportSites(dir).then(
      (list) => current && setSites(list),
      (e: ApiError) => current && setError(errorText(e))
    )
    return () => {
      current = false
    }
  }, [dir])

  /** Goes on with the sites of `next`: what was picked elsewhere is let go. */
  const start = (next: From, list: ImportSite[] | null) => {
    setFrom(next)
    setSites(list)
    setPicked(new Set())
    setSearch('')
    setError(null)
  }
  /** Lets the user pick a file and lists its sites. */
  const pickFile = async () => {
    try {
      const file = await browserImportFile()
      if (file) {
        start({ file: file.name }, file.sites)
      }
    } catch (e) {
      setError(errorText(e as ApiError))
    }
  }
  /** Imports the picked sites; a failure is told here, so nothing has to be picked again. */
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      await importCookies(profile.id, dir === null ? { kind: 'file' } : { kind: 'chrome', dir }, [
        ...picked
      ])
      onClose()
    } catch (e) {
      setError(errorText(e as ApiError))
      setBusy(false)
    }
  }
  /** Picks `site`, or lets it go. */
  const toggle = (site: string, on: boolean) => {
    const next = new Set(picked)
    if (on) {
      next.add(site)
    } else {
      next.delete(site)
    }
    setPicked(next)
  }

  const words = search.trim().toLowerCase()
  const found = (sites ?? []).filter((s) => s.site.includes(words))

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{t('browser.import.title', { name: profileName(t, profile) })}</DialogTitle>
        {dir !== null && isMac && (
          <p className="text-[13px] text-muted-foreground">{t('browser.import.mac')}</p>
        )}
        {chrome?.length === 0 && !from && (
          <p className="text-[13px] text-muted-foreground">{t('browser.import.noChrome')}</p>
        )}
        <div className="flex min-w-0 items-center gap-2">
          {chrome !== null && chrome.length > 0 && (
            <Select
              value={dir ?? ''}
              disabled={busy}
              onValueChange={(next) => next && start({ dir: next }, null)}
            >
              <SelectTrigger size="sm" aria-label={t('browser.import.from')}>
                <SelectValue placeholder={t('browser.import.from')} />
              </SelectTrigger>
              <SelectContent>
                {chrome.map((p) => (
                  <SelectItem key={p.dir} value={p.dir}>
                    {t('browser.import.chrome', { name: p.name })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void pickFile()}>
            {t('browser.import.file')}
          </Button>
          {from && 'file' in from && (
            <span className="min-w-0 truncate text-[13px] text-muted-foreground">{from.file}</span>
          )}
        </div>
        {sites && (
          <>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('browser.import.search')}
              aria-label={t('browser.import.search')}
            />
            <div className="-mx-1 max-h-64 overflow-y-auto px-1">
              {found.slice(0, SHOWN).map(({ site, cookies }) => (
                <label key={site} className="flex min-h-8 items-center gap-2.5 text-[13px]">
                  <Checkbox
                    checked={picked.has(site)}
                    disabled={busy}
                    onCheckedChange={(on) => toggle(site, on === true)}
                  />
                  <span className="min-w-0 flex-1 truncate">{site}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {t('browser.import.cookies', { n: cookies })}
                  </span>
                </label>
              ))}
              {found.length === 0 && (
                <p className="py-2 text-[13px] text-muted-foreground">{t('browser.import.none')}</p>
              )}
              {found.length > SHOWN && (
                <p className="py-2 text-[13px] text-muted-foreground">
                  {t('browser.import.more', { n: found.length - SHOWN })}
                </p>
              )}
            </div>
            <p className="text-[12px] text-muted-foreground">{t('browser.import.hint')}</p>
          </>
        )}
        {error && (
          <p role="alert" className="text-[13px] text-red">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" disabled={busy || picked.size === 0} onClick={() => void run()}>
            {t('browser.import.go', { n: picked.size })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
