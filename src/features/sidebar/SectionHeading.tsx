/** A sidebar section's heading and its right-click menu. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PencilIcon, Trash2Icon } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '../../components/ui/context-menu'
import type { SidebarSection } from '../../lib/api'
import { useApp } from '../../stores/app'
import { NameDialog } from './NameDialog'

/** A section's heading in a project's list; right-click renames or deletes it (its chats stay). */
export function SectionHeading({ section }: { section: SidebarSection }) {
  const { t } = useTranslation()
  const [renaming, setRenaming] = useState(false)
  const app = useApp.getState
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="truncate px-4 pt-2 pb-0.5 text-[12px] text-faint">{section.name}</div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={() => setRenaming(true)}>
            <PencilIcon aria-hidden />
            {t('sectionMenu.rename')}
          </ContextMenuItem>
          <ContextMenuItem
            className="text-destructive [&_svg]:text-destructive"
            onSelect={() => void app().deleteSection(section.projectId, section.id)}
          >
            <Trash2Icon aria-hidden />
            {t('sectionMenu.delete')}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {renaming && (
        <NameDialog
          title={t('sectionMenu.rename')}
          initial={section.name}
          onSave={(name) => void app().renameSection(section.projectId, section.id, name)}
          onClose={() => setRenaming(false)}
        />
      )}
    </>
  )
}
