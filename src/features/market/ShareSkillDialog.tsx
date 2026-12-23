/**
 * Sharing one skill (Phase 4 §6.7.7): the files that would go, then the link, which can be taken
 * back. Nothing leaves the computer before "Create link".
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
import * as api from '../../lib/api'
import type { ApiError, MarketItem, SkillLink, SkillPreview } from '../../lib/api'
import { copyText, errorText } from '../../lib/toast'
import { SkillFiles } from './SkillFiles'

/** The dialog for the skill `item` of an account. */
export function ShareSkillDialog({
  accountId,
  item,
  onClose
}: {
  accountId: string
  item: MarketItem
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [skill, setSkill] = useState<SkillPreview | null>(null)
  const [link, setLink] = useState<SkillLink | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    api.skillPreview(accountId, item.id).then(
      (s) => live && setSkill(s),
      (e: ApiError) => live && setError(errorText(e))
    )
    return () => {
      live = false
    }
  }, [accountId, item.id])

  /** Runs one server call, showing its error here. */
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

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[480px]">
        <DialogTitle>{t('market.share.title', { name: skill?.name ?? item.name })}</DialogTitle>
        <DialogDescription>{t('market.share.warning')}</DialogDescription>
        {link ? (
          <p className="rounded-lg border border-border px-3 py-2 font-mono text-[12.5px] break-all select-text">
            {link.url}
          </p>
        ) : (
          skill && <SkillFiles skill={skill} />
        )}
        {error && (
          <p role="alert" className="text-[13px] text-red">
            {error}
          </p>
        )}
        <DialogFooter>
          {link ? (
            <>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api.skillUnshare(link.id)
                    setLink(null)
                  })
                }
              >
                {t('market.share.takeBack')}
              </Button>
              <Button onClick={() => void copyText(link.url)}>{t('market.share.copy')}</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose}>
                {t('market.share.cancel')}
              </Button>
              <Button
                disabled={busy || !skill}
                onClick={() =>
                  skill &&
                  void run(async () =>
                    setLink(await api.skillShare(accountId, item.id, skill.digest))
                  )
                }
              >
                {t('market.share.create')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
