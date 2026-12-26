/**
 * Terminals that go on while the app is closed (Phase 5 row 1): what each says about its tab when
 * it starts, and how the next run of the app takes it up again.
 */
import { z } from 'zod'
import { ptyKill, terminalsKept, type KeptTerminal } from '../../lib/api'
import { useKeepRunning } from '../../lib/terminal/keepRunning'
import type { Released } from './entry'

/**
 * What shows a terminal: a tab of a project, a saved command's tab, a chat open as a terminal, or
 * the floating panel.
 */
const keptTab = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('terminal'),
    projectId: z.string(),
    id: z.string(),
    name: z.string().optional(),
    session: z.string().optional()
  }),
  z.object({ kind: z.literal('command'), projectId: z.string(), id: z.string() }),
  z.object({ kind: z.literal('cli'), projectId: z.string(), id: z.string() }),
  z.object({ kind: z.literal('floating'), id: z.string(), n: z.number() })
])
export type KeptTab = z.infer<typeof keptTab>

/**
 * A terminal that went on, and what showed it. `lost`: the computer restarted, so only its text is
 * left, for another program to go on under.
 */
export type Back = { tab: KeptTab; from: Released; lost: boolean }

/** What a terminal that starts leaves for the next run of the app. */
export const noteFor = (tab: KeptTab): string => JSON.stringify(tab)

/** What the note says; null for one this version can't read. */
function read(note: string): KeptTab | null {
  try {
    return keptTab.parse(JSON.parse(note))
  } catch {
    return null
  }
}

/** Takes `t` up: how the terminal registry goes on with it. */
const released = (t: KeptTerminal): Released => ({
  id: t.id,
  running: true,
  text: t.text,
  cols: t.cols,
  rows: t.rows
})

/**
 * The terminals that went on, those `has` a place for; the others end, since nothing shows them.
 * Null while the background program is slow to start. With `host`, those on that SSH host.
 */
export async function terminalsBack(
  has: (tab: KeptTab) => boolean,
  host: string | null = null
): Promise<Back[] | null> {
  const all = await terminalsKept(useKeepRunning.getState().on, host).catch(() => [])
  return (
    all?.flatMap((t) => {
      const tab = read(t.tab)
      if (tab && has(tab)) {
        // A command that is lost only shows its text: nothing runs again unasked.
        const lost = t.lost && tab.kind !== 'command'
        if (lost) {
          void ptyKill(t.id).catch(() => undefined)
        }
        return { tab, from: released(t), lost }
      }
      void ptyKill(t.id).catch(() => undefined)
      return []
    }) ?? null
  )
}

/** The registry's key of the terminal in `tab`. */
export const keyOfTab = (tab: KeptTab) => `${tab.kind}:${tab.id}`
