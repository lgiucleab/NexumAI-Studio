/**
 * When an automation runs: the presets the editor offers, the rule text the backend keeps for
 * each (`src-tauri/src/automations/schedule.rs` reads it), and how it is said.
 */
import type { TFunction } from 'i18next'
import { clock } from '../chat/format'

/** The weekdays as the rules name them, Monday first. */
export const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
/** The editor's choices. */
export const REPEATS = ['hourly', 'daily', 'weekdays', 'weekly', 'custom'] as const

/** A schedule as the editor shows it; what a choice doesn't use keeps its last value. */
export type When = {
  repeat: (typeof REPEATS)[number]
  /** `HH:MM`, 24 hours. */
  time: string
  day: (typeof DAYS)[number]
  /** The minute of every hour. */
  minute: number
  /** A cron line or RRULE of the user's own. */
  text: string
}

const WORKDAYS = DAYS.slice(0, 5).join(',')
const two = (n: string | number) => String(n).padStart(2, '0')

/** Reads a rule; one no preset writes is `custom`. */
export function readWhen(text: string): When {
  const when: When = { repeat: 'custom', time: '09:00', day: 'MO', minute: 0, text }
  const hourly = /^FREQ=HOURLY;BYMINUTE=(\d+)$/.exec(text)
  if (hourly) {
    return { ...when, repeat: 'hourly', minute: Number(hourly[1]) }
  }
  const m = /^FREQ=(DAILY|WEEKLY)(?:;BYDAY=([A-Z,]+))?;BYHOUR=(\d+);BYMINUTE=(\d+)$/.exec(text)
  if (!m) {
    return when
  }
  const timed = { ...when, time: `${two(m[3])}:${two(m[4])}` }
  if (m[1] === 'DAILY') {
    return m[2] ? when : { ...timed, repeat: 'daily' }
  }
  if (m[2] === WORKDAYS) {
    return { ...timed, repeat: 'weekdays' }
  }
  const day = DAYS.find((d) => d === m[2])
  return day ? { ...timed, repeat: 'weekly', day } : when
}

/** Writes the rule. */
export function writeWhen(when: When): string {
  if (when.repeat === 'custom') {
    return when.text
  }
  if (when.repeat === 'hourly') {
    return `FREQ=HOURLY;BYMINUTE=${when.minute}`
  }
  const [hour, minute] = when.time.split(':').map(Number)
  const days = { daily: null, weekdays: WORKDAYS, weekly: when.day }[when.repeat]
  const freq = days ? `FREQ=WEEKLY;BYDAY=${days}` : 'FREQ=DAILY'
  return `${freq};BYHOUR=${hour};BYMINUTE=${minute}`
}

/** A weekday's name in the interface language. */
export function dayName(day: When['day'], language: string): string {
  // 5 January 2026 was a Monday.
  const date = new Date(2026, 0, 5 + DAYS.indexOf(day))
  return new Intl.DateTimeFormat(language, { weekday: 'long' }).format(date)
}

/** The user's own rule as typed, for a tooltip; nothing for one a preset writes. */
export const ruleOf = (text: string) => (readWhen(text).repeat === 'custom' ? text : undefined)

/** When a rule of one time a day runs: on some weekdays, or one day of the month; else null. */
function onceADay(text: string) {
  const rule = /^FREQ=(?:DAILY|WEEKLY)(?:;BYDAY=([A-Z,]+))?;BYHOUR=(\d+);BYMINUTE=(\d+)$/.exec(text)
  if (rule) {
    const named = rule[1]?.split(',')
    return {
      hour: +rule[2],
      minute: +rule[3],
      days: DAYS.filter((d) => !named || named.includes(d))
    }
  }
  const cron = /^(\d+)\s+(\d+)\s+(\*|\d+)\s+\*\s+(\*|[0-7](?:[-,][0-7])*)$/.exec(text.trim())
  if (!cron || (cron[3] !== '*' && cron[4] !== '*')) {
    return null
  }
  // Cron counts from Sunday, 0 or 7; a range has both its ends.
  const on = new Set<string>()
  for (const part of cron[4] === '*' ? ['0-6'] : cron[4].split(',')) {
    const [from, to = from] = part.split('-').map(Number)
    for (let d = from; d <= to; d++) {
      on.add(DAYS[(d + 6) % 7])
    }
  }
  return {
    hour: +cron[2],
    minute: +cron[1],
    days: DAYS.filter((d) => on.has(d)),
    date: cron[3] === '*' ? undefined : +cron[3]
  }
}

/** A rule in words ("Weekdays, 9:00"); one with more to it only says it is the user's own. */
export function sayWhen(text: string, t: TFunction, language: string): string {
  const hourly = /^(?:FREQ=HOURLY;BYMINUTE=(\d+)|(\d+)\s+\*\s+\*\s+\*\s+\*)$/.exec(text.trim())
  if (hourly) {
    return t('automations.when.hourlyAt', { minute: two(hourly[1] ?? hourly[2]) })
  }
  const at = onceADay(text)
  if (!at || at.days.length === 0) {
    return t('automations.when.own')
  }
  const time = clock(new Date(2026, 0, 5, at.hour, at.minute).getTime(), language)
  if (at.date !== undefined) {
    return t('automations.when.monthlyAt', { count: at.date, ordinal: true, time })
  }
  if (at.days.length === DAYS.length) {
    return t('automations.when.dailyAt', { time })
  }
  if (at.days.join(',') === WORKDAYS) {
    return t('automations.when.weekdaysAt', { time })
  }
  const day = new Intl.ListFormat(language).format(at.days.map((d) => dayName(d, language)))
  return t('automations.when.weeklyAt', { day, time })
}

/** A moment by its distance: "Tomorrow, 9:00", "Sat, 9:00", else "3 Dec, 9:00". */
export function dayAndTime(ms: number, language: string, now = Date.now()): string {
  const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0)
  const days = Math.round((midnight(ms) - midnight(now)) / 86_400_000)
  const day =
    Math.abs(days) <= 1
      ? new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(days, 'day')
      : new Intl.DateTimeFormat(
          language,
          Math.abs(days) < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' }
        ).format(ms)
  return `${day.charAt(0).toLocaleUpperCase(language)}${day.slice(1)}, ${clock(ms, language)}`
}
