/**
 * Settings → Terminal: whether agents and terminals go on while the app is closed, and what of
 * them runs now.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { backgroundWork, type Work } from '../../../lib/api'
import { setKeepRunning, useKeepRunning } from '../../../lib/terminal/keepRunning'
import { some, useQuit } from '../../quit/store'
import { useCountText } from '../../quit/useCountText'
import { SettingRow } from '../rows'

/** How often what runs is counted again while it shows. */
const EVERY = 2000

/** The switch, and with it on the row that says what runs and stops it. */
export function KeepRunning() {
  const { t } = useTranslation()
  const { on } = useKeepRunning()
  const counted = useCountText()
  const [count, setCount] = useState<Work['all'] | null>(null)
  useEffect(() => {
    if (!on) {
      return
    }
    const read = () =>
      void backgroundWork().then(
        (work) => setCount(work.background),
        () => setCount(null)
      )
    read()
    const id = setInterval(read, EVERY)
    return () => clearInterval(id)
  }, [on])
  const runs = count !== null && some(count)
  return (
    <>
      <SettingRow
        id="keepRunning"
        title={t('settings.terminal.keep')}
        description={t('settings.terminal.keepDescription')}
      >
        <Switch
          aria-label={t('settings.terminal.keep')}
          checked={on}
          onCheckedChange={setKeepRunning}
        />
      </SettingRow>
      {on && (
        <SettingRow
          title={t('settings.terminal.background')}
          description={runs ? counted(count) : t('settings.terminal.backgroundNone')}
        >
          <Button
            variant="outline"
            size="sm"
            disabled={!runs}
            onClick={() => count && useQuit.setState({ asked: { what: 'stop', count } })}
          >
            {t('settings.terminal.stopAll')}
          </Button>
        </SettingRow>
      )}
    </>
  )
}
