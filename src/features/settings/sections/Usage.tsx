/** Settings → Accounts and agents: live usage on or off, for all providers and for each one. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '@/components/ClientBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useApp } from '../../../stores/app'
import { euroRate, parseRate, RATE_KEY } from '../../limits/math'
import { askLive, setLive, useLive } from '../../statusbar/live'
import { LIVE_CLIENTS } from '../../statusbar/prefs'
import { ROWS, SettingRow } from '../rows'

/** How many euros a dollar is, for the costs on the Usage page; only a good number is kept. */
export function EuroRate() {
  const { t } = useTranslation()
  const [text, setText] = useState(() => String(euroRate()))
  return (
    <SettingRow id="euroRate" title={t('limits.rateLabel')} description={t('limits.rateHint')}>
      <Input
        aria-label={t('limits.rateLabel')}
        aria-invalid={parseRate(text) === null}
        inputMode="decimal"
        className="h-8 w-20 text-right"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          if (parseRate(e.target.value) !== null) {
            localStorage.setItem(RATE_KEY, e.target.value)
          }
        }}
        onBlur={() => setText(String(euroRate()))}
      />
    </SettingRow>
  )
}

/** The Usage section. */
export function UsageSection() {
  const { t } = useTranslation()
  const { on, off, state } = useLive()
  const accounts = useApp((s) => s.accounts)
  return (
    <div className={ROWS}>
      <SettingRow id="liveUsage" title={t('usage.live')} description={t('usage.liveHint')}>
        <div className="flex items-center gap-3">
          {on && (
            <Button type="button" size="sm" variant="outline" onClick={() => void askLive(true)}>
              {t('statusBar.refresh')}
            </Button>
          )}
          <Switch
            aria-label={t('usage.live')}
            checked={on === true}
            onCheckedChange={(v) => void setLive({ on: v })}
          />
        </div>
      </SettingRow>
      {on &&
        LIVE_CLIENTS.map((c) => {
          const name = t(`clients.${c}`)
          const mine = accounts.filter((a) => a.client === c)
          const bad = mine.map((a) => state[a.id]).find((s) => s && s !== 'ok')
          return (
            <SettingRow
              key={c}
              className="pl-4"
              title={
                <span className="flex items-center gap-2">
                  <ClientBadge client={c} size={14} />
                  {name}
                </span>
              }
              description={
                !mine.length
                  ? t('usage.noAccount')
                  : bad && !off.includes(c)
                    ? t(`usage.state.${bad}`, { name })
                    : c === 'copilot'
                      ? t('usage.copilot')
                      : undefined
              }
            >
              <Switch
                aria-label={name}
                checked={!off.includes(c)}
                onCheckedChange={(v) =>
                  void setLive({ off: v ? off.filter((x) => x !== c) : [...off, c] })
                }
              />
            </SettingRow>
          )
        })}
    </div>
  )
}
