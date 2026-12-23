/**
 * Starts the Telegram bots with the window, and gives them what they say in the language of the
 * app: every text lives in the locale files, and the backend has none.
 */
import i18n from '../../i18n'
import { botsStart } from '../../lib/api'

/** Sends the bots' texts in the current language; the first time also starts them. */
function send() {
  const say = (key: string) => i18n.t(`bots.says.${key}`)
  void botsStart({
    hello: say('hello'),
    fresh: say('fresh'),
    stopped: say('stopped'),
    textOnly: say('textOnly'),
    inApp: say('inApp'),
    allow: say('allow'),
    yes: say('yes'),
    no: say('no'),
    failed: say('failed'),
    limit: say('limit'),
    answered: say('answered'),
    menuNew: say('menuNew'),
    menuStop: say('menuStop')
  }).catch(() => null)
}

/** Starts the bots; returns the stop of the language's watch. */
export function startBots(): () => void {
  send()
  i18n.on('languageChanged', send)
  return () => i18n.off('languageChanged', send)
}
