/**
 * Adding a theme plugin (Phase 4 §6.7.4): its address or folder first, then what it is, who it is
 * from and the little it can do, before anything is kept.
 */
import { CheckIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { projectsPickFolder, themePluginRead, type ApiError } from '../../../lib/api'
import { currentTheme, setTheme } from '../../../lib/theme'
import { isHardToRead } from '../../../lib/themes/page-colors'
import { addAppThemes, usable, type AppTheme } from '../../../lib/themes/store'
import { errorText } from '../../../lib/toast'
import { Swatches } from './ThemeRow'

/** A plugin that was read, waiting for the answer. */
type Found = { name: string; author: string | null; source: string; themes: AppTheme[] }

/** The dialog. */
export function AddTheme({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [found, setFound] = useState<Found | null>(null)

  /** Reads the plugin at `source` and asks about it. */
  async function read(source: string) {
    setBusy(true)
    setError('')
    try {
      const plugin = await themePluginRead(source)
      const themes = usable(plugin)
      if (themes.length > 0) {
        setFound({ ...plugin, themes })
      } else {
        setError(t('settings.themes.unreadable'))
      }
    } catch (e) {
      setError(errorText(e as ApiError))
    }
    setBusy(false)
  }

  /** Asks for a folder and reads the plugin in it. */
  async function choose() {
    const folder = await projectsPickFolder().catch(() => null)
    if (folder) {
      await read(folder)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[460px]">
        {found ? (
          <>
            <DialogTitle>{t('settings.themes.question', { name: found.name })}</DialogTitle>
            <DialogDescription>
              {found.author
                ? t('settings.themes.by', { author: found.author })
                : t('settings.themes.local')}
            </DialogDescription>
            <p className="flex items-center gap-2 text-sm">
              <CheckIcon size={14} aria-hidden className="text-success" />
              {t('settings.themes.can')}
            </p>
            <p className="text-sm text-muted-foreground">{t('settings.themes.cannot')}</p>
            <ul className="max-h-[36vh] overflow-y-auto rounded-lg border border-border px-3 py-1">
              {found.themes.map((theme) => (
                <li key={theme.id} className="flex items-center gap-3 py-1.5 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{theme.name}</span>
                    {isHardToRead(theme.colors) && (
                      <span className="block text-xs text-warning">
                        {t('settings.themes.hard')}
                      </span>
                    )}
                  </span>
                  <Swatches colors={theme.terminal} />
                </li>
              ))}
            </ul>
            <p className="truncate font-mono text-xs text-faint">{found.source}</p>
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                {t('settings.terminal.cancel')}
              </Button>
              <Button
                onClick={() => {
                  addAppThemes(found.themes)
                  // One that is only for the other interface shows it.
                  if (!found.themes.some((theme) => theme.mode === currentTheme())) {
                    setTheme(found.themes[0]!.mode)
                  }
                  onClose()
                }}
              >
                {t('settings.themes.confirm')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="contents"
            onSubmit={(e) => {
              e.preventDefault()
              void read(address.trim())
            }}
          >
            <DialogTitle>{t('settings.themes.add')}</DialogTitle>
            <DialogDescription>{t('settings.themes.addDescription')}</DialogDescription>
            <Input
              autoFocus
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              aria-label={t('settings.themes.address')}
              aria-invalid={!!error}
              placeholder={t('settings.themes.addressPlaceholder')}
            />
            {error && (
              <p role="alert" className="text-[13px] text-red">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                className="mr-auto"
                disabled={busy}
                onClick={() => void choose()}
              >
                {t('settings.themes.folder')}
              </Button>
              <Button type="submit" disabled={busy || !address.trim()}>
                {t(busy ? 'settings.themes.reading' : 'settings.themes.look')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
