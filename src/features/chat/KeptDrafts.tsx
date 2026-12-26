/** The message box's "Drafts" button: the messages put aside with ⌘S, to use again or delete. */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import type { KeptDraft } from '../../lib/api'
import { timeAgo } from '../../lib/format'
import { useApp } from '../../stores/app'
import { useKeptDrafts } from '../../stores/keptDrafts'
import { baseName } from './Attachments'
import { DOT } from './format'

/** The button and its list; nothing while no message is put aside. */
export function KeptDrafts(p: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Puts it back in the box. */
  onUse: (draft: KeptDraft) => void
}) {
  const { t } = useTranslation()
  const { list, load, forget } = useKeptDrafts()
  const projects = useApp((s) => s.projects)
  useEffect(() => void load(), [load])
  if (list.length === 0) {
    return null
  }
  return (
    <Popover open={p.open} onOpenChange={p.onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs whitespace-nowrap text-muted-foreground hover:bg-default hover:text-foreground"
        >
          {t('chat.drafts.button')} {list.length}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        aria-label={t('chat.drafts.title')}
        className="flex max-h-[50vh] w-96 flex-col overflow-y-auto p-1.5"
      >
        <h4 className="px-2 py-1 text-xs text-muted-foreground">{t('chat.drafts.title')}</h4>
        {list.map((d) => (
          <div key={d.id} className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => p.onUse(d)}
              className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-left text-[13px] outline-none hover:bg-default focus-visible:bg-default"
            >
              <span className="block truncate">
                {d.text.trim().split('\n')[0] || d.files.map(baseName).join(', ')}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {[projects.find((x) => x.id === d.projectId)?.name, timeAgo(d.savedAt)]
                  .filter(Boolean)
                  .join(DOT)}
              </span>
            </button>
            <Button size="sm" variant="ghost" onClick={() => void forget(d.id)}>
              {t('chat.drafts.delete')}
            </Button>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  )
}
