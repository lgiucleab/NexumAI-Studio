/** The cleanup rules' switches, for the app's settings and for a project's own (§6.1.7). */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../../components/ui/input'
import { Switch } from '../../components/ui/switch'
import * as api from '../../lib/api'
import type { CleanupRules, Rule, Worktree } from '../../lib/api'
import { ROWS, SettingRow } from '../settings/rows'
import { allOn } from './tags'
import { useRuleChange } from './useRuleChange'

/** Each rule and the field that holds its days. */
const RULES: { rule: Rule; days?: 'unchangedDays' | 'inactiveDays' }[] = [
  { rule: 'merged' },
  { rule: 'unchanged', days: 'unchangedDays' },
  { rule: 'inactive', days: 'inactiveDays' }
]

/** The rules and protections; `onSave` stores a change once confirmed. */
export function RulesForm(p: {
  projectId: string | null
  rules: CleanupRules
  onSave: (rules: CleanupRules) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const { rules, projectId } = p
  const [found, setFound] = useState<Worktree[] | null>(null)
  const { change, dialog } = useRuleChange(projectId)
  // "3 match now", for rules that are off too.
  useEffect(() => {
    let open = true
    api
      .cleanupScan(projectId, allOn(rules))
      .then((list) => open && setFound(list))
      // The count is a hint: without it the switches still work.
      .catch(() => {})
    return () => void (open = false)
  }, [projectId, rules])
  const save = (patch: Partial<CleanupRules>) => {
    const next = { ...rules, ...patch }
    void change(rules, next, () => p.onSave(next))
  }
  return (
    <>
      <h3 className="mt-2 text-sm font-medium">{t('cleanup.auto')}</h3>
      <p className="text-settings-detail text-muted-foreground">{t('cleanup.autoHint')}</p>
      <div className={ROWS}>
        {RULES.map(({ rule, days }) => {
          const name = t(`cleanup.rule.${rule}`)
          const n = found?.filter((w) => w.rules.includes(rule)).length
          return (
            <SettingRow
              key={rule}
              id={`cleanup-${rule}`}
              title={name}
              description={t(`cleanup.rule.${rule}Hint`)}
            >
              {n !== undefined && (
                <span className="text-settings-detail text-faint">{t('cleanup.match', { n })}</span>
              )}
              {days && (
                <Days
                  key={rules[days]}
                  label={t('cleanup.days', { rule: name })}
                  value={rules[days]}
                  onChange={(v) => save({ [days]: v })}
                />
              )}
              <Switch
                aria-label={name}
                checked={rules[rule]}
                onCheckedChange={(on) => save({ [rule]: on })}
              />
            </SettingRow>
          )
        })}
      </div>
      <h3 className="mt-2 text-sm font-medium">{t('cleanup.protection')}</h3>
      <div className={ROWS}>
        <SettingRow title={t('cleanup.always')} description={t('cleanup.alwaysHint')} />
        <SettingRow
          id="cleanup-ignored"
          title={t('cleanup.ignored')}
          description={t('cleanup.ignoredHint')}
        >
          <Switch
            aria-label={t('cleanup.ignored')}
            checked={rules.keepIgnored}
            onCheckedChange={(keepIgnored) => save({ keepIgnored })}
          />
        </SettingRow>
      </div>
      {dialog}
    </>
  )
}

/** A number of days, saved when left or on Enter; anything out of range goes back. */
function Days(p: { label: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(p.value))
  const done = () => {
    const v = Number(text)
    if (Number.isInteger(v) && v >= 1 && v <= 3650 && v !== p.value) {
      p.onChange(v)
    }
    // A refused or cancelled change shows the stored value again.
    setText(String(p.value))
  }
  return (
    <Input
      type="number"
      min={1}
      max={3650}
      aria-label={p.label}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      className="w-20"
    />
  )
}
