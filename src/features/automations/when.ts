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

/** A rule in words ("Weekdays, 9:00"); the user's own as typed. */
export function sayWhen(text: string, t: TFunction, language: string): string {
  const when = readWhen(text)
  if (when.repeat === 'custom') {
    return text
  }
  if (when.repeat === 'hourly') {
    return t('automations.when.hourlyAt', { minute: two(when.minute) })
  }
  const [hour, minute] = when.time.split(':').map(Number)
  const time = clock(new Date(2026, 0, 5, hour, minute).getTime(), language)
  if (when.repeat === 'weekly') {
    return t('automations.when.weeklyAt', { day: dayName(when.day, language), time })
  }
  return when.repeat === 'daily'
    ? t('automations.when.dailyAt', { time })
    : t('automations.when.weekdaysAt', { time })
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
