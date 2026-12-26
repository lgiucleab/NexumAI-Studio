/** The app's icon in the Dock or taskbar while it is open (Phase 4 §6.9.7), kept on this device. */
import { create } from 'zustand'
import { appSetIcon, type AppIcon } from './api'
import { toastError } from './toast'

/** The icons to choose from. */
export const APP_ICONS: AppIcon[] = ['default', 'mono', 'light']

const KEY = 'nexum.appIcon'

/** The icon in use. */
export const useAppIcon = create<{ icon: AppIcon }>()(() => ({
  icon: APP_ICONS.find((i) => i === localStorage.getItem(KEY)) ?? 'default'
}))

/** Shows `icon` and remembers it, unless the system refuses. */
export async function setAppIcon(icon: AppIcon): Promise<void> {
  try {
    await appSetIcon(icon)
  } catch (e) {
    return toastError(e as Parameters<typeof toastError>[0])
  }
  localStorage.setItem(KEY, icon)
  useAppIcon.setState({ icon })
}

/** Shows the chosen icon again when a window opens; the default is there by itself. */
export function applyAppIcon(): void {
  const { icon } = useAppIcon.getState()
  if (icon !== 'default') {
    void appSetIcon(icon).catch(() => {})
  }
}
