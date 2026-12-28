/**
 * Links that open the app with a message already written (`src-tauri/src/links.rs`). The text goes
 * into a new chat's message box with a band above it that says where it came from; only the user
 * sends it.
 */
import { listen } from '@tauri-apps/api/event'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import i18n from '../../i18n'
import * as api from '../../lib/api'
import { toastError } from '../../lib/toast'
import { isMain } from '../../lib/windowLabel'
import { useApp } from '../../stores/app'
import { intoComposer } from './addToChat'
import { dropFromComposer, without } from './mentions'

/**
 * The link whose text is in each project's new chat.
 * shortcut: in memory, so after a restart the kept text has no band; save it with the draft if
 * links are used a lot.
 */
export const useAppLinks = create<Record<string, api.AppLink>>(() => ({}))

/** Forgets a project's link: its text was sent, or taken out. */
export const forgetLink = (projectId: string) =>
  useAppLinks.setState(({ [projectId]: _gone, ...rest }) => rest, true)

/** Takes a link's text out of the message box again. */
export function clearLink(projectId: string) {
  const text = useAppLinks.getState()[projectId]?.prompt
  if (text) {
    dropFromComposer(projectId, text, [])
    // The box may be behind another tab.
    useApp.setState((s) => ({
      prefill: {
        ...s.prefill,
        [projectId]: without(s.prefill[projectId] ?? '', text)
      }
    }))
  }
  forgetLink(projectId)
}

/** Opens the link that waits, if one does. */
export async function takeLink(): Promise<void> {
  const link = await api.linkTake().catch(toastError)
  if (!link) {
    return
  }
  const { projects, activeProject, open } = useApp.getState()
  const usable = projects.filter((p) => p.path && !p.scratch)
  const project =
    usable.find((p) => p.id === link.projectId) ??
    usable.find((p) => p.id === activeProject) ??
    usable[0]
  if (!project) {
    toast.error(i18n.t('chat.link.noProject'))
    return
  }
  if (link.prompt) {
    clearLink(project.id)
    intoComposer(project.id, link.prompt)
    useAppLinks.setState({ [project.id]: link })
  }
  await open({ kind: 'draft', projectId: project.id })
}

/** Opens links for as long as the main window lives. Mounted once, in the shell. */
export function useLinkOpening(): void {
  const ready = useApp((s) => s.ready === 'ok')
  useEffect(() => {
    if (!ready || !isMain) {
      return
    }
    const off = listen('link://open', () => void takeLink())
    // The one the app was started with.
    void takeLink()
    return () => void off.then((stop) => stop())
  }, [ready])
}
