/** Sizes and ages in the app's language, without translated strings of their own. */
import i18n from '../i18n'

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte']
const DAY = 86_400_000

/** A size on disk: "212 MB", "1.4 GB". */
export function fileSize(bytes: number): string {
  const step = Math.min(
    UNITS.length - 1,
    Math.max(0, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1000)))
  )
  const value = bytes / 1000 ** step
  return new Intl.NumberFormat(i18n.language, {
    style: 'unit',
    unit: UNITS[step],
    unitDisplay: 'short',
    maximumFractionDigits: value < 10 && step > 1 ? 1 : 0
  }).format(value)
}

/** How long ago `at` (Unix ms) was, short: "now", "5m ago", "9d ago"; or `long`: "9 days ago". */
export function timeAgo(
  at: number,
  now = Date.now(),
  style: Intl.RelativeTimeFormatStyle = 'narrow'
): string {
  const min = Math.max(0, Math.floor((now - at) / 60_000))
  const [n, unit]: [number, Intl.RelativeTimeFormatUnit] =
    min < 1
      ? [0, 'second']
      : min < 60
        ? [min, 'minute']
        : min < 1440
          ? [Math.floor(min / 60), 'hour']
          : min < 1440 * 365
            ? [Math.floor(min / 1440), 'day']
            : [Math.floor(min / 1440 / 365), 'year']
  return new Intl.RelativeTimeFormat(i18n.language, {
    numeric: n === 0 ? 'auto' : 'always',
    style
  }).format(-n, unit)
}

/** How long ago `at` (Unix ms) was, in days: "today", "12 days ago". */
export function daysAgo(at: number, now = Date.now()): string {
  const days = Math.max(0, Math.floor((now - at) / DAY))
  return new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto' }).format(-days, 'day')
}
