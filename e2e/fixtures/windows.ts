/** The fixture backend's windows: an extra one (`window.__window`) starts with the fixture chat. */
import { session } from './data'

export const windowReplies = {
  window_open: () => 'w-1',
  window_start: () =>
    window.__window
      ? JSON.stringify([
          { projectId: session.projectId, tab: { kind: 'session', id: session.id, view: 'chat' } }
        ])
      : null
}
