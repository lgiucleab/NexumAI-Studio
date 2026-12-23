/** The editor's schedule: how often, then the time, the day, the minute or a rule of one's own. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../../components/ui/input'
import { Choice } from './Choice'
import { DAYS, dayAndTime, dayName, REPEATS, type When } from './when'

/** 9:00 on the first of each month. */
const EXAMPLE = '0 9 1 * *'

/** The fields; `next` is when it runs next (null = never, undefined = not known yet). */
export function WhenFields({
  when,
  next,
  onChange
}: {
  when: When
  next: number | null | undefined
  onChange: (when: When) => void
}) {
  const { t, i18n } = useTranslation()
  const hint = useId()
  const field = 'block w-32 flex-none'
  const label = 'mb-1 block text-[13px] text-muted-foreground'
  return (
    <div>
      <div className="flex items-end gap-2.5">
        <Choice
          label={t('automations.when.label')}
          value={when.repeat}
          options={REPEATS.map((r) => ({ value: r, label: t(`automations.when.${r}`) }))}
          onChange={(repeat) => onChange({ ...when, repeat: repeat as When['repeat'] })}
        />
        {when.repeat === 'weekly' && (
          <Choice
            label={t('automations.when.day')}
            value={when.day}
            options={DAYS.map((d) => ({ value: d, label: dayName(d, i18n.language) }))}
            onChange={(day) => onChange({ ...when, day: day as When['day'] })}
          />
        )}
        {when.repeat === 'hourly' && (
          <label className={field}>
            <span className={label}>{t('automations.when.minute')}</span>
            <Input
              type="number"
              min={0}
              max={59}
              className="h-8"
              value={when.minute}
              onChange={(e) =>
                onChange({
                  ...when,
                  minute: Math.min(59, Math.max(0, Math.trunc(Number(e.target.value)) || 0))
                })
              }
            />
          </label>
        )}
        {when.repeat !== 'hourly' && when.repeat !== 'custom' && (
          <label className={field}>
            <span className={label}>{t('automations.when.time')}</span>
            <Input
              type="time"
              required
              className="h-8"
              value={when.time}
              // Empty while it is being typed over: the last whole time stays.
              onChange={(e) => e.target.value && onChange({ ...when, time: e.target.value })}
            />
          </label>
        )}
        {when.repeat === 'custom' && (
          <Input
            aria-label={t('automations.when.custom')}
            aria-describedby={hint}
            aria-invalid={next === null}
            placeholder={EXAMPLE}
            spellCheck={false}
            className="h-8 flex-1 font-mono text-[12.5px]"
            value={when.text}
            onChange={(e) => onChange({ ...when, text: e.target.value })}
          />
        )}
      </div>
      <p id={hint} className={`mt-1 text-[12px] ${next === null ? 'text-red' : 'text-faint'}`}>
        {next === null
          ? t('automations.when.invalid')
          : next !== undefined &&
            t('automations.when.next', { time: dayAndTime(next, i18n.language) })}
      </p>
    </div>
  )
}
