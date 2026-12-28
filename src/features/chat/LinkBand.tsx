/** Above the message box of a new chat whose text came from a link: read it before you send it. */
import { Link2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { clearLink, useAppLinks } from './appLink'

/** The band; nothing when the text is the user's own. */
export function LinkBand({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const link = useAppLinks((s) => s[projectId])
  if (!link) {
    return null
  }
  return (
    <div
      role="status"
      className="mx-auto mb-2 flex w-[calc(100%-36px)] max-w-(--chat-content-max-width) items-start gap-2 rounded-lg border px-3 py-1.5 text-[13px]"
    >
      <Link2 aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{t('chat.link.title')}</div>
        <div className="break-words text-muted-foreground">
          {t('chat.link.read')}{' '}
          {link.removed > 0 && t('chat.link.removed', { count: link.removed })}{' '}
          {link.repo && !link.projectId && t('chat.link.otherProject', { repo: link.repo })}
        </div>
      </div>
      <Button size="xs" variant="outline" onClick={() => clearLink(projectId)}>
        {t('chat.link.clear')}
      </Button>
    </div>
  )
}
