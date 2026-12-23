/** Tests for how an automation's schedule is read, written and said. */
import type { TFunction } from 'i18next'
import { expect, test } from 'vitest'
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

test('a schedule is said in words, a custom one as typed', () => {
  expect(sayWhen('FREQ=DAILY;BYHOUR=9;BYMINUTE=0', t, 'es')).toBe(
    'automations.when.dailyAt{"time":"9:00"}'
  )
  expect(sayWhen('FREQ=WEEKLY;BYDAY=TH;BYHOUR=14;BYMINUTE=0', t, 'es')).toBe(
    'automations.when.weeklyAt{"day":"jueves","time":"14:00"}'
  )
  expect(sayWhen('0 9 1 * *', t, 'es')).toBe('0 9 1 * *')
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
