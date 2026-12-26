/** Settings → Chat → Starred models: their order in the model window, and the user's names for them. */
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { moveStar, renameModel, useModelNames, useStars } from '../../../stores/models'
import { ownName } from '../../chat/modelName'
import { SettingRow } from '../rows'

/** The row and its list. */
export function StarredModels() {
  const { t } = useTranslation()
  const stars = useStars()
  const names = useModelNames()
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  /** Keeps the name and leaves editing. */
  const save = () => {
    if (editing) {
      renameModel(editing.id, editing.name)
    }
    setEditing(null)
  }
  return (
    <div>
      <SettingRow
        id="starredModels"
        title={t('settings.chat.stars')}
        description={t('settings.chat.starsHint')}
      />
      {stars.length > 0 && (
        <ul className="rounded-lg border border-border mb-3.5 px-3 py-1">
          {stars.map((id, i) => {
            const own = ownName(id)
            const name = names[id] ?? own
            return (
              <li key={id} className="flex min-h-10 items-center gap-1 text-sm">
                {editing?.id === id ? (
                  <Input
                    autoFocus
                    aria-label={t('settings.chat.starName')}
                    maxLength={60}
                    placeholder={own}
                    value={editing.name}
                    onChange={(e) => setEditing({ id, name: e.target.value })}
                    onBlur={save}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        save()
                      }
                      if (e.key === 'Escape') {
                        // Only the field, not the Settings window.
                        e.stopPropagation()
                        setEditing(null)
                      }
                    }}
                    className="mr-auto h-8 max-w-[260px]"
                  />
                ) : (
                  <span className="mr-auto min-w-0">
                    <span className="block truncate">{name}</span>
                    {names[id] && (
                      <span className="block truncate text-xs text-muted-foreground">{own}</span>
                    )}
                  </span>
                )}
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('settings.chat.starUp', { name })}
                  disabled={i === 0}
                  onClick={() => moveStar(id, -1)}
                >
                  <ArrowUpIcon className="size-3.5" />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('settings.chat.starDown', { name })}
                  disabled={i === stars.length - 1}
                  onClick={() => moveStar(id, 1)}
                >
                  <ArrowDownIcon className="size-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t('settings.chat.starRenameOf', { name })}
                  onClick={() => setEditing({ id, name: names[id] ?? '' })}
                >
                  {t('settings.chat.starRename')}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
