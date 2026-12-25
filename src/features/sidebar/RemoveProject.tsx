/** Asks before a project leaves the app, from its sidebar menu or its Settings page. */
import { useTranslation } from 'react-i18next'
import type { Project } from '../../lib/api'
import { useApp } from '../../stores/app'
import { AskDialog } from '../settings/AskDialog'

/** The question; `onDone` runs once it was removed. */
export function RemoveProject(p: { project: Project; onClose: () => void; onDone?: () => void }) {
  const { t } = useTranslation()
  return (
    <AskDialog
      ask={{
        title: t('projectMenu.removeTitle', { name: p.project.name }),
        body: t('projectMenu.removeBody'),
        yes: t('common.remove'),
        run: async () => {
          await useApp.getState().removeProject(p.project.id)
          p.onDone?.()
        }
      }}
      onClose={p.onClose}
    />
  )
}
