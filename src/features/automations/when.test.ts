/** Tests for how an automation's schedule is read, written and said. */
import type { TFunction } from 'i18next'
import { expect, test } from 'vitest'
import i18n from '../../i18n'
import { dayAndTime, readWhen, sayWhen, writeWhen } from './when'

const t = ((key: string, o?: object) =>
  `${key}${o ? JSON.stringify(o) : ''}`) as unknown as TFunction

test('each preset writes its rule and is read back from it', () => {
  const rules = {
    hourly: 'FREQ=HOURLY;BYMINUTE=15',
    daily: 'FREQ=DAILY;BYHOUR=16;BYMINUTE=30',
    weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0',
    weekly: 'FREQ=WEEKLY;BYDAY=TH;BYHOUR=14;BYMINUTE=5'
  }
  for (const [repeat, rule] of Object.entries(rules)) {
    const when = readWhen(rule)
    expect(when.repeat).toBe(repeat)
    expect(writeWhen(when)).toBe(rule)
  }
  expect(readWhen(rules.weekly)).toMatchObject({ day: 'TH', time: '14:05' })
  expect(readWhen(rules.hourly).minute).toBe(15)
})

test('anything else is kept as it was typed', () => {
  for (const text of ['0 9 1 * *', 'FREQ=WEEKLY;BYDAY=MO,TH;BYHOUR=9;BYMINUTE=0']) {
    const when = readWhen(text)
    expect(when.repeat).toBe('custom')
    expect(writeWhen(when)).toBe(text)
  }
})

test('a schedule is said in words', () => {
  expect(sayWhen('FREQ=DAILY;BYHOUR=9;BYMINUTE=0', t, 'es')).toBe(
    'automations.when.dailyAt{"time":"9:00"}'
  )
  expect(sayWhen('FREQ=WEEKLY;BYDAY=TH;BYHOUR=14;BYMINUTE=0', t, 'es')).toBe(
    'automations.when.weeklyAt{"day":"jueves","time":"14:00"}'
  )
})

test('a cron line or RRULE of one time a day is said in words too', () => {
  const say = (rule: string) => sayWhen(rule, i18n.t, 'en').replaceAll('\u202f', ' ')
  expect(say('0 9 1 * *')).toBe('1st of each month, 9:00 AM')
  expect(say('30 14 22 * *')).toBe('22nd of each month, 2:30 PM')
  expect(say('0 9 * * *')).toBe('Every day, 9:00 AM')
  expect(say('0 9 * * 1-5')).toBe('Weekdays, 9:00 AM')
  expect(say('0 9 * * 0')).toBe('Every Sunday, 9:00 AM')
  expect(say('0 9 * * 1,4')).toBe('Every Monday and Thursday, 9:00 AM')
  expect(say('FREQ=WEEKLY;BYDAY=MO,TH;BYHOUR=9;BYMINUTE=0')).toBe(
    'Every Monday and Thursday, 9:00 AM'
  )
  expect(say('15 * * * *')).toBe('Every hour, at :15')
  // Anything with more to it is not guessed at.
  for (const rule of ['*/5 9 * * *', '0 9 1 * 1', '0 9 1 6 *', 'FREQ=MONTHLY;BYDAY=1MO']) {
    expect(say(rule)).toBe('A rule of its own')
  }
})

test('a time says its day by its distance', () => {
  const now = new Date(2026, 11, 23, 18, 0).getTime()
  const at = (day: number, month = 11) => new Date(2026, month, day, 9, 0).getTime()
  expect(dayAndTime(at(23), 'es', now)).toBe('Hoy, 9:00')
  expect(dayAndTime(at(24), 'es', now)).toBe('Mañana, 9:00')
  expect(dayAndTime(at(22), 'es', now)).toBe('Ayer, 9:00')
  expect(dayAndTime(at(26), 'es', now)).toBe('Sáb, 9:00')
  expect(dayAndTime(at(3), 'es', now)).toBe('3 dic, 9:00')
})
