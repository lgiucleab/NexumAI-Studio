//! Usage limits as the CLIs word them (Phase 4 §6.2.4): whether an error says the account's limit
//! is used up, and when it says the limit resets. Only for text the CLI sent as an error, never
//! for prose. Wording as in Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026
//! Lovecast Inc.

use crate::events::{AgentEvent, UsageInfo};
use chrono::{DateTime, Datelike, Days, Local, NaiveDate, NaiveTime, TimeZone, Utc};

/// The event for a turn's error: a used-up limit, or any other error.
pub fn event(message: String, now: DateTime<Utc>) -> AgentEvent {
    if is_limit(&message) {
        AgentEvent::Limit {
            resets_at: resets_at(&message, now),
            message,
        }
    } else {
        AgentEvent::Error { message }
    }
}

/// Whether an error says that a usage limit is used up: "You've hit your session limit · resets
/// 3pm", "You've hit your usage limit.", "Weekly limit reached", "Claude AI usage limit reached|…".
/// A full context ("Context limit reached") is not one.
fn is_limit(message: &str) -> bool {
    let m = message.to_lowercase().replace('\u{2019}', "'");
    let hit = m
        .split_once("you've hit your ")
        .and_then(|(_, rest)| rest.split(['.', '·', '\n']).next())
        .is_some_and(|what| what.contains("limit"));
    let reached = ["usage", "session", "weekly", "5-hour", "opus", "sonnet"]
        .iter()
        .any(|w| m.contains(&format!("{w} limit reached")));
    hit || reached
}

/// The reset time in the message, if it gives one: "resets 3pm", "resets 3:30pm (Europe/Madrid)",
/// "resets Nov 20, 9am", or the seconds older versions append ("…reached|1790000000").
/// The CLI writes it in this computer's own time zone.
fn resets_at(message: &str, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    if let Some((_, secs)) = message.trim().rsplit_once('|') {
        return DateTime::from_timestamp(secs.trim().parse().ok()?, 0);
    }
    let lower = message.to_lowercase();
    let (_, after) = lower.split_once("resets ")?;
    let text = after.split(['(', '·', '\n']).next()?.trim();
    let text = text.trim_end_matches('.').replace(" at ", ", ");
    let (date, time) = match text.rsplit_once(", ") {
        Some((d, t)) => (Some(d), t),
        None => (None, text.as_str()),
    };
    let time = clock(time)?;
    let today = now.with_timezone(&Local).date_naive();
    let at = |day: NaiveDate| {
        let local = Local.from_local_datetime(&day.and_time(time)).earliest()?;
        Some(local.with_timezone(&Utc)).filter(|t| *t > now)
    };
    let Some(date) = date else {
        return at(today).or_else(|| at(today.checked_add_days(Days::new(1))?));
    };
    let parse = |d: &str| NaiveDate::parse_from_str(d, "%b %d, %Y").ok();
    if date.contains(',') {
        return at(parse(date)?);
    }
    // No year: this one, or the next when it is already past.
    [today.year(), today.year() + 1]
        .iter()
        .find_map(|y| at(parse(&format!("{date}, {y}"))?))
}

/// "3pm", "3:30 pm".
fn clock(text: &str) -> Option<NaiveTime> {
    let t = text.replace(' ', "");
    let (digits, pm) = match (t.strip_suffix("am"), t.strip_suffix("pm")) {
        (Some(d), _) => (d, false),
        (_, Some(d)) => (d, true),
        _ => return None,
    };
    let (h, m) = digits.split_once(':').unwrap_or((digits, "0"));
    let h: u32 = h.parse().ok().filter(|h| (1..=12).contains(h))?;
    NaiveTime::from_hms_opt(h % 12 + if pm { 12 } else { 0 }, m.parse().ok()?, 0)
}

/// The account's usage once `message` said a limit is used up, from its last reading: that window
/// stands at 100% until `resets_at` (or its own known reset). None for a limit that is not one of
/// the two windows (one model's, or paid credits). The second value is the reset to wait for.
pub fn used_up(
    message: &str,
    resets_at: Option<DateTime<Utc>>,
    last: UsageInfo,
    now: DateTime<Utc>,
) -> (Option<UsageInfo>, Option<DateTime<Utc>>) {
    let m = message.to_lowercase();
    let other = ["opus", "sonnet", "fable", "haiku", "spend", "credit"];
    if other.iter().any(|w| m.contains(w)) {
        return (None, resets_at);
    }
    let weekly = if m.contains("week") {
        true
    } else if m.contains("session") || m.contains("5-hour") {
        false
    } else {
        last.seven_day_pct > last.five_hour_pct
    };
    let known = if weekly {
        last.seven_day_resets_at
    } else {
        last.five_hour_resets_at
    };
    let until = resets_at.or(known.filter(|t| *t > now));
    let mut usage = last;
    if weekly {
        (usage.seven_day_pct, usage.seven_day_resets_at) = (Some(100.0), until);
    } else {
        (usage.five_hour_pct, usage.five_hour_resets_at) = (Some(100.0), until);
    }
    (Some(usage), until)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A moment in this computer's time zone.
    fn local(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> DateTime<Utc> {
        Local
            .with_ymd_and_hms(y, mo, d, h, mi, 0)
            .unwrap()
            .with_timezone(&Utc)
    }

    #[test]
    fn tells_a_used_up_limit_from_other_errors() {
        for text in [
            "You've hit your session limit · resets 3pm (America/New_York)",
            "You\u{2019}ve hit your weekly limit · resets Nov 20, 9am",
            "You've hit your usage limit. Upgrade to Pro, or try again later.",
            "You've hit your limit",
            "Weekly limit reached",
            "Claude AI usage limit reached|1790000000",
        ] {
            assert!(is_limit(text), "{text}");
        }
        for text in [
            "Context limit reached",
            "You've hit your stride. The rate limit test passes",
            "API Error: 500",
            "Prompt is too long",
        ] {
            assert!(!is_limit(text), "{text}");
        }
    }

    #[test]
    fn reads_when_the_limit_resets() {
        let now = local(2026, 11, 18, 14, 0);
        let at = |t: &str| resets_at(t, now);
        assert_eq!(
            at("limit · resets 3pm (X/Y)"),
            Some(local(2026, 11, 18, 15, 0))
        );
        assert_eq!(
            at("limit · resets 3:30 pm"),
            Some(local(2026, 11, 18, 15, 30))
        );
        // Already past today: tomorrow's.
        assert_eq!(at("limit · resets 12am"), Some(local(2026, 11, 19, 0, 0)));
        assert_eq!(at("resets Nov 20, 9am"), Some(local(2026, 11, 20, 9, 0)));
        assert_eq!(at("resets Nov 20 at 9am"), Some(local(2026, 11, 20, 9, 0)));
        assert_eq!(at("resets Jan 2, 9am"), Some(local(2027, 1, 2, 9, 0)));
        assert_eq!(at("resets Jan 2, 2027, 9am"), Some(local(2027, 1, 2, 9, 0)));
        assert_eq!(
            at("reached|1790000000"),
            DateTime::from_timestamp(1_790_000_000, 0)
        );
        for none in ["You've hit your limit", "resets soon", "resets 25pm"] {
            assert_eq!(at(none), None, "{none}");
        }
    }

    #[test]
    fn the_window_that_is_used_up_stands_at_100() {
        let now = local(2026, 11, 18, 14, 0);
        let (five, week) = (local(2026, 11, 18, 18, 0), local(2026, 11, 20, 9, 0));
        let last = UsageInfo {
            five_hour_pct: Some(97.0),
            five_hour_resets_at: Some(five),
            seven_day_pct: Some(40.0),
            seven_day_resets_at: Some(week),
            long: None,
        };
        let (u, at) = used_up("You've hit your usage limit.", None, last.clone(), now);
        assert_eq!((u.unwrap().five_hour_pct, at), (Some(100.0), Some(five)));
        let (u, at) = used_up("You've hit your weekly limit", None, last.clone(), now);
        let u = u.unwrap();
        assert_eq!(
            (u.seven_day_pct, u.five_hour_pct),
            (Some(100.0), Some(97.0))
        );
        assert_eq!(at, Some(week));
        // One model's limit says nothing about the account's windows.
        assert_eq!(
            used_up("You've hit your Opus limit", None, last, now),
            (None, None)
        );
    }
}
