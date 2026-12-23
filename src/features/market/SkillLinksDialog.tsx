/**
 * Skill links (Phase 4 §6.7.7): adding the skill behind one, after a look at its files, and the
 * links the user made, to copy or take back.
 */
import { useEffect, useState } from 'react'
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
import * as api from '../../lib/api'
import type { Account, ApiError, SkillLink, SkillPreview } from '../../lib/api'
import { copyText, errorText } from '../../lib/toast'
import { SkillFiles } from './SkillFiles'

/** The dialog; a skill is added to `account`. */
export function SkillLinksDialog({
  account,
  onAdded,
  onClose
}: {
  account: Account
  onAdded: () => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const [address, setAddress] = useState('')
  const [skill, setSkill] = useState<SkillPreview | null>(null)
  const [mine, setMine] = useState<SkillLink[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    api.skillLinks().then(
      (links) => live && setMine(links),
      // Signed out there are none to show, and adding one needs no sign-in.
      (e: ApiError) =>
        live && !['skills.sign_in', 'sync.disabled'].includes(e.code) && setError(errorText(e))
    )
    return () => {
      live = false
    }
  }, [])

  /** Runs one call, showing its error here. */
  async function run(call: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await call()
    } catch (e) {
      setError(errorText(e as ApiError))
    }
    setBusy(false)
  }

  const alert = error && (
    <p role="alert" className="text-[13px] text-red">
      {error}
    </p>
  )
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[480px]">
        {skill ? (
          <>
            <DialogTitle>{t('market.share.question', { name: skill.name })}</DialogTitle>
            <DialogDescription>{t('market.share.careful')}</DialogDescription>
            <SkillFiles skill={skill} />
            {alert}
            <DialogFooter>
              <Button variant="ghost" onClick={() => setSkill(null)}>
                {t('market.share.cancel')}
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api.skillLinkAdd(account.id, address.trim(), skill.digest)
                    onAdded()
                    onClose()
                  })
                }
              >
                {t('market.share.addTo', { account: account.name })}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogTitle>{t('market.share.links')}</DialogTitle>
            <DialogDescription>{t('market.share.linksDescription')}</DialogDescription>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                void run(async () => setSkill(await api.skillLinkRead(address.trim())))
              }}
            >
              <Input
                autoFocus
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                aria-label={t('market.share.paste')}
                placeholder={t('market.share.paste')}
              />
              <Button type="submit" disabled={busy || !address.trim()}>
                {t('market.share.look')}
              </Button>
            </form>
            {alert}
            {mine.length > 0 && (
              <section aria-label={t('market.share.mine')} className="min-h-0">
                <h3 className="text-[12.5px] font-medium text-muted-foreground">
                  {t('market.share.mine')}
                </h3>
                <ul className="max-h-[36vh] divide-y divide-border overflow-y-auto">
                  {mine.map((link) => (
                    <li key={link.id} className="flex items-center gap-2 py-2 text-sm">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{link.name}</span>
                        <span className="block text-xs text-faint">
                          {new Date(link.createdAt).toLocaleDateString(i18n.language)}
                        </span>
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => void copyText(link.url)}>
                        {t('market.share.copy')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await api.skillUnshare(link.id)
                            setMine((all) => all.filter((l) => l.id !== link.id))
                          })
                        }
                      >
                        {t('market.share.takeBack')}
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
