/** A project's first settings: its name, how its new chats start, and what its Run button starts. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { Project } from '../../../lib/api'
import type { NewChats } from '../../../lib/project-prefs'
import { runsAlone, useApp } from '../../../stores/app'
import { openQuickDialog } from '../../quick/dialog'
import { ROWS, SettingRow } from '../rows'

/** A select's "nobody chose": Radix takes no empty value. */
const NONE = 'none'
/** Where new chats can work, the usual way first. */
const CHATS = [
  { value: NONE, label: 'settings.project.chatsAuto' },
  { value: 'folder', label: 'settings.project.chatsFolder' },
  { value: 'copy', label: 'settings.project.chatsCopy' }
] as const

/** The rows. */
export function NewChatRows({ project }: { project: Project }) {
  const { t } = useTranslation()
  const accounts = useApp((s) => s.accounts)
  const prefs = useApp((s) => s.projectPrefs[project.id])
  const change = useApp((s) => s.setProjectPrefs)
  const command = useApp((s) => s.commands[project.id]?.find(runsAlone))
  const usual = accounts.find((a) => a.id === prefs?.account)
  return (
    <div className={ROWS}>
      <SettingRow id="projectName" title={t('settings.project.name')}>
        <Name key={project.name} project={project} />
      </SettingRow>
      <SettingRow
        id="projectAccount"
        title={t('settings.project.account')}
        description={t('settings.project.accountHint')}
      >
        <Select
          value={usual?.id ?? NONE}
          onValueChange={(v) => change(project.id, { account: v === NONE ? undefined : v })}
        >
          <SelectTrigger size="sm" className="max-w-64" aria-label={t('settings.project.account')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value={NONE}>{t('settings.project.accountLast')}</SelectItem>
            {accounts.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                <span>{a.name}</span>{' '}
                <span className="text-muted-foreground">{t(`clients.${a.client}`)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
      <SettingRow
        id="projectChats"
        title={t('settings.project.chats')}
        description={t('settings.project.chatsHint')}
      >
        <Select
          value={prefs?.chats ?? NONE}
          onValueChange={(v) =>
            change(project.id, { chats: v === NONE ? undefined : (v as NewChats) })
          }
        >
          <SelectTrigger size="sm" className="max-w-72" aria-label={t('settings.project.chats')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {CHATS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {t(o.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
      <SettingRow
        id="projectRun"
        title={t('settings.project.run')}
        description={t('settings.project.runHint')}
      >
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="max-w-64"
          onClick={() => openQuickDialog(command ?? null, project.id)}
        >
          <span className={command ? 'truncate font-mono' : 'truncate'}>
            {command?.command ?? t('settings.project.addCommand')}
          </span>
        </Button>
      </SettingRow>
    </div>
  )
}

/** The name, saved when its field is left or on Enter; a blank one goes back. */
function Name({ project }: { project: Project }) {
  const { t } = useTranslation()
  const [text, setText] = useState(project.name)
  const save = () => {
    const name = text.trim()
    if (name && name !== project.name) {
      void useApp.getState().renameProject(project.id, name)
    } else {
      setText(project.name)
    }
  }
  return (
    <Input
      aria-label={t('settings.project.name')}
      className="w-64"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}
