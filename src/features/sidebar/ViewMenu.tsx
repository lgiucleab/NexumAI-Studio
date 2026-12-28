/** The sidebar list's heading, which says how the chats are listed and changes it. */
import { useTranslation } from 'react-i18next'
import { ChevronIcon } from '../../components/icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { useSidebar, type SidebarView } from '../../stores/sidebar'

/** "By project" or "Latest first", with a menu of the two. */
export function ViewMenu() {
  const { t } = useTranslation()
  const { view, show } = useSidebar()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="-ml-1.5 flex h-6 min-w-0 items-center gap-1 rounded-md px-1.5 text-muted-foreground hover:bg-default hover:text-foreground"
        >
          <span className="truncate">{t(`sidebar.view.${view}`)}</span>
          <ChevronIcon className="rotate-90" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup value={view} onValueChange={(v) => show(v as SidebarView)}>
          <DropdownMenuRadioItem value="project">{t('sidebar.view.project')}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="latest">{t('sidebar.view.latest')}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
