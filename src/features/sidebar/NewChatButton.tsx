/** The sidebar's "New chat": one in the project on screen, or beside it in another or in none. */
import { ChevronDownIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PlusIcon } from '../../components/icons'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { useApp } from '../../stores/app'
import { useKeyText } from '../../lib/keyboard/shortcuts'
import { newChat } from './chats'

/** The button and its menu. */
export function NewChatButton() {
  const { t } = useTranslation()
  const projects = useApp((s) => s.projects)
  const active = useApp((s) => s.activeProject)
  const keys = useKeyText('newChat')
  // A project without its folder here can't have a new chat.
  const here = projects.find((p) => p.id === active && p.path)
  return (
    <div className="flex gap-1 px-2.5 pb-2 max-sm:pt-2.5">
      {here && (
        <Button
          size="sm"
          variant="outline"
          className="flex-1"
          data-tour="new-session"
          title={keys || undefined}
          onClick={() => newChat(here.id)}
        >
          <PlusIcon aria-hidden />
          {t('sidebar.newSession')}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            className={here ? 'px-2' : 'flex-1'}
            aria-label={t('sidebar.newChatWhere')}
          >
            {!here && t('sidebar.newSession')}
            <ChevronDownIcon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-[300px]">
          <DropdownMenuLabel>{t('sidebar.newChatWhere')}</DropdownMenuLabel>
          {projects
            .filter((p) => p.path && !p.scratch)
            .map((p) => (
              <DropdownMenuItem key={p.id} onSelect={() => newChat(p.id)}>
                <span className="truncate">{p.name}</span>
              </DropdownMenuItem>
            ))}
          <DropdownMenuItem onSelect={() => void useApp.getState().newLooseChat()}>
            {t('sidebar.noProject')}
            <span className="ml-auto pl-4 text-[13px] text-faint">{t('sidebar.onlyHere')}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
