//! When an automation runs (Phase 4 §6.7.1): a five-field cron line, or the repeating rules
//! (RRULE) its presets write (`FREQ=HOURLY|DAILY|WEEKLY` with `BYDAY`, `BYHOUR`, `BYMINUTE`).
//! Both become the same sets of minutes, hours and days. Times are the computer's own: one that
//! the clock change repeats runs once, and one it skips runs that much later.
//! Ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use chrono::{DateTime, Datelike, Duration, LocalResult, NaiveDate, NaiveDateTime, TimeZone};

/// The furthest a rare date can be: 29 February skips eight years around some centuries.
const DAYS_AHEAD: u32 = 9 * 366;
/// The longest line worth reading.
const MAX_LEN: usize = 2048;
const DAYS: [&str; 7] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const DAY_NAMES: [&str; 7] = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTH_NAMES: [&str; 12] = [
    "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
];

/// One cron field: bit `n` is on when `n` matches, and `any` when it has a `*`.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Field {
    bits: u64,
    any: bool,
}

impl Field {
    /// Whether `n` matches.
    fn has(self, n: u32) -> bool {
        self.bits >> n & 1 == 1
    }

    /// The numbers that match, in order.
    fn numbers(self) -> impl Iterator<Item = u32> {
        (0..64).filter(move |n| self.has(*n))
    }

    /// Reads `text`: `*`, numbers, ranges and `/steps`, separated by commas. `names` stand for
    /// the numbers from `first` on.
    fn parse(text: &str, min: u32, max: u32, names: &[&str], first: u32) -> Option<Self> {
        let number = |t: &str| -> Option<u32> {
            let named = names.iter().position(|n| n.eq_ignore_ascii_case(t));
            let n = named.map_or_else(|| digits(t), |i| Some(i as u32 + first))?;
            (min..=max).contains(&n).then_some(n)
        };
        let mut field = Self {
            bits: 0,
            any: false,
        };
        for term in text.split(',') {
            let (range, step) = match term.split_once('/') {
                Some((r, s)) => (r, Some(digits(s)?)),
                None => (term, None),
            };
            // A step larger than the range is a typo: it would match its first number only.
            if step.is_some_and(|s| s == 0 || s > max - min) {
                return None;
            }
            let (from, to) = match range.split_once('-') {
                _ if range == "*" => {
                    field.any = true;
                    (min, max)
                }
                Some((a, b)) => (number(a)?, number(b)?),
                None => {
                    let n = number(range)?;
                    // `5/10` goes on from 5 to the end.
                    (n, if step.is_some() { max } else { n })
                }
            };
            if from > to {
                return None;
            }
            for n in (from..=to).step_by(step.unwrap_or(1) as usize) {
                field.bits |= 1 << n;
            }
        }
        Some(field)
    }

    /// Only `n`.
    fn only(n: u32) -> Self {
        Self {
            bits: 1 << n,
            any: false,
        }
    }

    /// Every number up to `max`.
    fn all(max: u32) -> Self {
        Self {
            bits: (1 << (max + 1)) - 1,
            any: true,
        }
    }
}

/// A plain decimal number.
fn digits(t: &str) -> Option<u32> {
    (t.len() <= 4 && t.bytes().all(|b| b.is_ascii_digit())).then(|| t.parse().ok())?
}

/// When something runs, by the clock on the wall.
#[derive(Debug, Clone, PartialEq)]
pub struct Schedule {
    minutes: Field,
    hours: Field,
    month_days: Field,
    months: Field,
    /// 0 is Sunday.
    week_days: Field,
}

impl Schedule {
    /// Reads a cron line or an RRULE; None when it says nothing that could ever run, or asks
    /// for something not supported (better refused than quietly left out).
    pub fn parse(text: &str) -> Option<Self> {
        if text.len() > MAX_LEN {
            return None;
        }
        let schedule = if text.contains('=') {
            Self::rrule(text.trim())
        } else {
            Self::cron(text)
        }?;
        // 31 February never comes.
        schedule.next_after(&chrono::Utc::now())?;
        Some(schedule)
    }

    /// Reads five cron fields.
    fn cron(text: &str) -> Option<Self> {
        let f: Vec<&str> = text.split_whitespace().collect();
        let [minute, hour, day, month, week] = f[..] else {
            return None;
        };
        let mut week_days = Field::parse(week, 0, 7, &DAY_NAMES, 0)?;
        // 7 is Sunday too.
        if week_days.has(7) {
            week_days.bits = week_days.bits & 0x7f | 1;
        }
        Some(Self {
            minutes: Field::parse(minute, 0, 59, &[], 0)?,
            hours: Field::parse(hour, 0, 23, &[], 0)?,
            month_days: Field::parse(day, 1, 31, &[], 0)?,
            months: Field::parse(month, 1, 12, &MONTH_NAMES, 1)?,
            week_days,
        })
    }

    /// Reads the RRULEs the presets write.
    fn rrule(text: &str) -> Option<Self> {
        let text = text.strip_prefix("RRULE:").unwrap_or(text);
        let mut parts = std::collections::HashMap::new();
        for part in text.split(';').filter(|p| !p.is_empty()) {
            let (key, value) = part.split_once('=')?;
            // Said twice, one of them would be lost.
            if parts.insert(key.to_ascii_uppercase(), value).is_some() {
                return None;
            }
        }
        // These say what happens anyway.
        if parts.remove("INTERVAL").is_some_and(|v| v != "1")
            || parts.remove("BYSECOND").is_some_and(|v| v != "0")
        {
            return None;
        }
        parts.remove("WKST");
        let freq = parts.remove("FREQ")?;
        let minute = digits(parts.remove("BYMINUTE").unwrap_or("0")).filter(|m| *m < 60)?;
        let mut schedule = Self {
            minutes: Field::only(minute),
            hours: Field::all(23),
            month_days: Field::all(31),
            months: Field::all(12),
            week_days: Field::all(6),
        };
        if freq != "HOURLY" {
            let hour = digits(parts.remove("BYHOUR").unwrap_or("9")).filter(|h| *h < 24)?;
            schedule.hours = Field::only(hour);
        }
        if freq == "WEEKLY" {
            let mut bits = 0;
            for day in parts.remove("BYDAY")?.split(',') {
                bits |= 1 << DAYS.iter().position(|d| *d == day)?;
            }
            schedule.week_days = Field { bits, any: false };
        }
        (matches!(freq, "HOURLY" | "DAILY" | "WEEKLY") && parts.is_empty()).then_some(schedule)
    }

    /// Whether it runs on `day`. As in cron, a day of the month and a weekday together mean
    /// either of them.
    fn on(&self, day: NaiveDate) -> bool {
        let month_day = self.month_days.has(day.day());
        let week_day = self.week_days.has(day.weekday().num_days_from_sunday());
        self.months.has(day.month())
            && if self.month_days.any || self.week_days.any {
                month_day && week_day
            } else {
                month_day || week_day
            }
    }

    /// The first run after `after`, in its time zone.
    pub fn next_after<Tz: TimeZone>(&self, after: &DateTime<Tz>) -> Option<DateTime<Tz>> {
        let zone = after.timezone();
        // A set time is one moment a day, whatever the clock does; every hour goes on through both.
        let fixed = !self.minutes.any && !self.hours.any;
        let mut day = after.naive_local().date();
        for _ in 0..DAYS_AHEAD {
            if self.on(day) {
                let times = self
                    .hours
                    .numbers()
                    .flat_map(|h| self.minutes.numbers().map(move |m| (h, m)))
                    .filter_map(|(h, m)| day.and_hms_opt(h, m, 0))
                    .flat_map(|wall| moments(&zone, wall, fixed));
                if let Some(next) = times.filter(|t| t > after).min() {
                    return Some(next);
                }
            }
            day = day.succ_opt()?;
        }
        None
    }
}

/// The moments a wall time names: two when the clock goes back over it (one when `fixed`), and
/// none when it is skipped (that much later when `fixed`).
fn moments<Tz: TimeZone>(zone: &Tz, wall: NaiveDateTime, fixed: bool) -> Vec<DateTime<Tz>> {
    match zone.from_local_datetime(&wall) {
        LocalResult::Single(t) => vec![t],
        LocalResult::Ambiguous(a, _) if fixed => vec![a],
        LocalResult::Ambiguous(a, b) => vec![a, b],
        LocalResult::None if fixed => {
            // Counted on from a time before the gap, which passes over it.
            let back = Duration::hours(3);
            let before = zone.from_local_datetime(&(wall - back)).earliest();
            before.map(|t| t + back).into_iter().collect()
        }
        LocalResult::None => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{FixedOffset, Utc};

    /// A zone like Madrid's in 2026: +1 in winter, +2 from 29 March 01:00 UTC to 25 October.
    #[derive(Clone, Copy, Debug)]
    struct Madrid;

    impl Madrid {
        /// The offset at a moment in UTC.
        fn at(utc: &NaiveDateTime) -> FixedOffset {
            let day = |m, d| {
                NaiveDate::from_ymd_opt(2026, m, d)
                    .unwrap()
                    .and_hms_opt(1, 0, 0)
            };
            let summer = *utc >= day(3, 29).unwrap() && *utc < day(10, 25).unwrap();
            FixedOffset::east_opt(if summer { 7200 } else { 3600 }).unwrap()
        }
    }

    impl TimeZone for Madrid {
        type Offset = FixedOffset;
        fn from_offset(_: &FixedOffset) -> Self {
            Madrid
        }
        fn offset_from_local_date(&self, d: &NaiveDate) -> LocalResult<FixedOffset> {
            self.offset_from_local_datetime(&d.and_hms_opt(12, 0, 0).unwrap())
        }
        fn offset_from_local_datetime(&self, l: &NaiveDateTime) -> LocalResult<FixedOffset> {
            let fits: Vec<_> = [7200, 3600]
                .into_iter()
                .filter_map(FixedOffset::east_opt)
                .filter(|o| Madrid::at(&(*l - *o)) == *o)
                .collect();
            match fits[..] {
                [] => LocalResult::None,
                [one] => LocalResult::Single(one),
                [a, b, ..] => LocalResult::Ambiguous(a, b),
            }
        }
        fn offset_from_utc_date(&self, d: &NaiveDate) -> FixedOffset {
            Madrid::at(&d.and_hms_opt(12, 0, 0).unwrap())
        }
        fn offset_from_utc_datetime(&self, u: &NaiveDateTime) -> FixedOffset {
            Madrid::at(u)
        }
    }

    /// The next `n` runs after `from` (UTC), as UTC text.
    fn next(schedule: &str, from: &str, n: usize) -> Vec<String> {
        let s = Schedule::parse(schedule).unwrap();
        let mut at: DateTime<Madrid> = from
            .parse::<DateTime<Utc>>()
            .unwrap()
            .with_timezone(&Madrid);
        (0..n)
            .map(|_| {
                at = s.next_after(&at).unwrap();
                at.with_timezone(&Utc).format("%m-%d %H:%M").to_string()
            })
            .collect()
    }

    #[test]
    fn presets_and_cron_name_the_same_times() {
        // 23 December 2026 is a Wednesday.
        let from = "2026-12-23T08:00:00Z";
        for s in [
            "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0",
            "0 9 * * 1-5",
        ] {
            assert_eq!(
                next(s, from, 3),
                ["12-24 08:00", "12-25 08:00", "12-28 08:00"],
                "{s}"
            );
        }
        assert_eq!(
            next("FREQ=HOURLY;BYMINUTE=15", from, 2),
            ["12-23 08:15", "12-23 09:15"]
        );
        assert_eq!(
            next("FREQ=DAILY;BYHOUR=18;BYMINUTE=30", from, 1),
            ["12-23 17:30"]
        );
        assert_eq!(
            next("*/20 * * * *", from, 3),
            ["12-23 08:20", "12-23 08:40", "12-23 09:00"]
        );
        assert_eq!(next("0 9 1 jan *", from, 1), ["01-01 08:00"]);
        assert_eq!(next("0 0 * * 7", from, 1), ["12-26 23:00"]);
    }

    #[test]
    fn a_day_of_the_month_and_a_weekday_together_mean_either() {
        // Fridays, and the 24th.
        let got = next("0 9 24 * 5", "2026-12-23T12:00:00Z", 3);
        assert_eq!(got, ["12-24 08:00", "12-25 08:00", "01-01 08:00"]);
    }

    #[test]
    fn a_rare_date_is_found_and_an_impossible_one_refused() {
        assert_eq!(
            next("0 9 29 2 *", "2026-12-23T12:00:00Z", 1),
            ["02-29 08:00"]
        );
        assert!(Schedule::parse("0 9 31 2 *").is_none());
    }

    #[test]
    fn the_clock_change_neither_skips_nor_repeats_a_fixed_time() {
        // 29 March: 02:30 does not exist, so it runs an hour later, at 03:30 (+2).
        assert_eq!(
            next("30 2 * * *", "2026-03-28T12:00:00Z", 2),
            ["03-29 01:30", "03-30 00:30"]
        );
        // 25 October: 02:30 comes twice; only the first counts.
        assert_eq!(
            next("30 2 * * *", "2026-10-24T12:00:00Z", 2),
            ["10-25 00:30", "10-26 01:30"]
        );
        // Every hour goes on through both passes.
        assert_eq!(
            next("30 * * * *", "2026-10-25T00:00:00Z", 3),
            ["10-25 00:30", "10-25 01:30", "10-25 02:30"]
        );
    }

    #[test]
    fn what_cannot_be_read_is_refused() {
        for bad in [
            "",
            "0 9 * *",
            "0 9 * * * *",
            "60 9 * * *",
            "0 24 * * *",
            "0 9 0 * *",
            "*/0 * * * *",
            "*/99 * * * *",
            "5-1 * * * *",
            "0 9 * * foo",
            "0,,5 9 * * *",
            "FREQ=MONTHLY;BYHOUR=9",
            "FREQ=DAILY;INTERVAL=2;BYHOUR=9",
            "FREQ=WEEKLY;BYHOUR=9",
            "FREQ=WEEKLY;BYDAY=XX;BYHOUR=9",
            "FREQ=DAILY;BYHOUR=9;BYHOUR=10",
            "FREQ=DAILY;BYHOUR=+9",
        ] {
            assert!(Schedule::parse(bad).is_none(), "{bad}");
        }
        assert!(Schedule::parse("RRULE:FREQ=DAILY;INTERVAL=1;BYHOUR=9").is_some());
    }
}
