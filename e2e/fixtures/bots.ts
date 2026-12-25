/** The mocked backend's Telegram bots: none at first; one added waits for its owner. */
import { emit } from '@tauri-apps/api/event'
import type { BotRow, BotSetup } from '../../src/lib/api'
import { session } from './data'

let list: BotRow[] = []

/** Tells the app, as the backend does. */
const changed = () => {
  void emit('bots://changed')
  return null
}

/** The first bot's owner sent the code, and a chat of theirs goes on. */
window.__pairBot = () => {
  list = list.map((r) => ({ ...r, bot: { ...r.bot, owner: 'Ana', sessionId: session.id } }))
  changed()
}

/** The bots' commands. A token with "server" in it is used by a server until it is taken over. */
export const botReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  bots_start: () => null,
  bots_list: () => list,
  bots_add: ({ setup, token, takeOver }) => {
    if (String(token).includes('server') && !takeOver) {
      // The app's own error shape, not an Error.
      // oxlint-disable-next-line no-throw-literal
      throw { code: 'bot.webhook', message: 'a server uses this bot' }
    }
    const bot = {
      id: 'bot-1',
      setup: setup as BotSetup,
      username: 'scout_bot',
      owner: null,
      sessionId: null
    }
    list = [{ bot, state: 'on' }]
    changed()
    return bot.id
  },
  bots_save: ({ setup }) => {
    list = list.map((r) => ({ ...r, bot: { ...r.bot, setup: setup as BotSetup } }))
    return changed()
  },
  bots_remove: () => {
    list = []
    return changed()
  },
  bots_pause: ({ paused }) => {
    list = list.map((r) => ({ ...r, state: paused ? 'paused' : 'on' }))
    return changed()
  },
  bots_code: () => ({ text: '/start 123456', link: 'https://t.me/scout_bot?start=123456' })
}
