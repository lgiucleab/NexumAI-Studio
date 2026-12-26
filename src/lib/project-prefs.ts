/**
 * How new chats of a project start (Settings → a project): with which account, and where they
 * work. Kept on this device; the app store holds them while it runs.
 */

/** Where new chats work; absent = in a separate copy only while another chat works. */
export type NewChats = 'folder' | 'copy'

/** One project's choices. */
export type ProjectPrefs = {
  /** The account new chats start with; absent = the last one used. */
  account?: string
  chats?: NewChats
}

const KEY = 'nexum.projectPrefs'

/** Every project's saved choices; what isn't one is left out. */
export function savedProjectPrefs(): Record<string, ProjectPrefs> {
  try {
    const all = Object.entries(JSON.parse(localStorage.getItem(KEY) ?? '{}') as object)
    return Object.fromEntries(
      all.map(([id, p]) => [
        id,
        {
          ...(typeof p?.account === 'string' && { account: p.account }),
          ...((p?.chats === 'folder' || p?.chats === 'copy') && { chats: p.chats })
        }
      ])
    )
  } catch {
    return {}
  }
}

/** Keeps them for the next start. */
export const saveProjectPrefs = (all: Record<string, ProjectPrefs>) =>
  localStorage.setItem(KEY, JSON.stringify(all))
