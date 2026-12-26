//! What each provider answers, as the windows Nexum shows. Every field is optional: these pages
//! are not documented and change.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use crate::events::{LongWindow, UsageInfo, WindowKind};
use chrono::{DateTime, Utc};
use serde_json::Value;

type Time = Option<DateTime<Utc>>;

/// A number, also when written as text.
fn num(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str()?.trim().parse().ok())
        .filter(|n| n.is_finite())
}

/// A time: seconds or milliseconds since 1970, or written out.
fn time(v: &Value) -> Time {
    match num(v) {
        Some(n) if n > 1e10 => DateTime::from_timestamp_millis(n as i64),
        Some(n) => DateTime::from_timestamp(n as i64, 0),
        None => DateTime::parse_from_rfc3339(v.as_str()?)
            .ok()
            .map(|t| t.to_utc()),
    }
}

/// `used` of `limit`, in percent.
fn share(used: Option<f64>, limit: Option<f64>) -> Option<f64> {
    let limit = limit.filter(|l| *l > 0.0)?;
    Some(used? / limit * 100.0)
}

/// Puts a window of so many minutes where it belongs: hours, a week, or longer.
fn place(u: &mut UsageInfo, minutes: f64, pct: f64, at: Time) {
    let pct = pct.clamp(0.0, 100.0);
    if minutes <= 1440.0 {
        (u.five_hour_pct, u.five_hour_resets_at) = (Some(pct), at);
    } else if minutes <= 8.0 * 1440.0 {
        (u.seven_day_pct, u.seven_day_resets_at) = (Some(pct), at);
    } else {
        u.long = Some(long(WindowKind::Month, pct, at));
    }
}

/// A window that is neither the five hours nor the week.
fn long(kind: WindowKind, pct: f64, resets_at: Time) -> LongWindow {
    LongWindow {
        kind,
        pct: pct.clamp(0.0, 100.0),
        resets_at,
    }
}

/// Whether there is anything to show.
fn some(u: UsageInfo) -> Option<UsageInfo> {
    (u != UsageInfo::default()).then_some(u)
}

/// Claude: `five_hour` and `seven_day`.
pub fn claude(v: &Value) -> Option<UsageInfo> {
    let mut u = UsageInfo::default();
    for (name, minutes) in [("five_hour", 300.0), ("seven_day", 10_080.0)] {
        let w = &v[name];
        if let Some(pct) = num(&w["utilization"]).or_else(|| num(&w["used_percentage"])) {
            place(&mut u, minutes, pct, time(&w["resets_at"]));
        }
    }
    some(u)
}

/// Codex: two windows that say their own length, or the cap of one seat of a team.
pub fn codex(v: &Value) -> Option<UsageInfo> {
    let mut u = UsageInfo::default();
    for (name, usual) in [("primary_window", 300.0), ("secondary_window", 10_080.0)] {
        let w = &v["rate_limit"][name];
        if let Some(pct) = num(&w["used_percent"]) {
            let minutes = num(&w["limit_window_seconds"]).map_or(usual, |s| s / 60.0);
            place(&mut u, minutes, pct, time(&w["reset_at"]));
        }
    }
    let cap = &v["spend_control"]["individual_limit"];
    if let (true, Some(left)) = (u == UsageInfo::default(), num(&cap["remaining_percent"])) {
        u.long = Some(long(
            WindowKind::Month,
            100.0 - left,
            time(&cap["reset_at"]),
        ));
    }
    some(u)
}

/// Cursor: the plan's own share of this billing month.
pub fn cursor(v: &Value) -> Option<UsageInfo> {
    let of = &v["individualUsage"];
    let (plan, overall) = (&of["plan"], &of["overall"]);
    let on = |p: &Value| p.is_object() && p["enabled"] != false;
    let pool = [plan, overall].into_iter().find(|p| on(p))?;
    let pct = num(&pool["totalPercentUsed"])
        .or_else(|| share(num(&pool["used"]), num(&pool["limit"])))?;
    let mut u = UsageInfo::default();
    let (start, end) = (time(&v["billingCycleStart"]), time(&v["billingCycleEnd"]));
    let minutes = start.zip(end).map(|(a, b)| (b - a).num_minutes() as f64);
    // A plan can be weekly.
    place(
        &mut u,
        minutes.filter(|m| *m > 0.0).unwrap_or(43_200.0),
        pct,
        end,
    );
    Some(u)
}

/// Cursor's page for the current period, in the shape of the other one.
pub fn cursor_period(v: &Value) -> Option<UsageInfo> {
    cursor(&serde_json::json!({
        "billingCycleStart": v["billingCycleStart"],
        "billingCycleEnd": v["billingCycleEnd"],
        "individualUsage": { "plan": v["planUsage"] }
    }))
}

/// Copilot: the month's premium requests, else its chats.
pub fn copilot(v: &Value) -> Option<UsageInfo> {
    let of = &v["quota_snapshots"];
    let used = |s: &Value| {
        if s["unlimited"] == true {
            // Without limit, unless the company's budget ran out.
            return Some(if s["has_quota"] == false { 100.0 } else { 0.0 });
        }
        let total = num(&s["entitlement"]);
        // The plan has none of these.
        if total == Some(0.0) {
            return None;
        }
        num(&s["percent_remaining"])
            .or_else(|| share(num(&s["remaining"]), total))
            .map(|left| 100.0 - left)
    };
    let pct = used(&of["premium_interactions"]).or_else(|| used(&of["chat"]))?;
    let at = time(&v["quota_reset_date_utc"]).or_else(|| time(&v["quota_reset_date"]));
    Some(UsageInfo {
        long: Some(long(WindowKind::Month, pct, at)),
        ..Default::default()
    })
}

/// Gemini: a share of each model's day; the most used one counts.
pub fn gemini(v: &Value) -> Option<UsageInfo> {
    let (left, at) = v["buckets"]
        .as_array()?
        .iter()
        .filter_map(|b| Some((num(&b["remainingFraction"])?, time(&b["resetTime"]))))
        .min_by(|a, b| a.0.total_cmp(&b.0))?;
    Some(UsageInfo {
        long: Some(long(WindowKind::Day, (1.0 - left) * 100.0, at)),
        ..Default::default()
    })
}

/// Grok: a share of the credits, or money used of the month's.
// shortcut: a plan that leaves its share out shows nothing, where Orca sometimes works out 0%.
pub fn grok(v: &Value) -> Option<UsageInfo> {
    let c = if v["config"].is_object() {
        &v["config"]
    } else {
        v
    };
    let at = time(&c["currentPeriod"]["end"]).or_else(|| time(&c["billingPeriodEnd"]));
    let mut u = UsageInfo::default();
    if let Some(pct) = num(&c["creditUsagePercent"]) {
        let kind = c["currentPeriod"]["type"].as_str().unwrap_or_default();
        let minutes = if kind.contains("MONTH") {
            43_200.0
        } else {
            10_080.0
        };
        place(&mut u, minutes, pct, at);
    } else {
        let money = |name: &str| num(&c[name]["val"]);
        place(
            &mut u,
            43_200.0,
            share(money("used"), money("monthlyLimit"))?,
            at,
        );
    }
    Some(u)
}

/// Kimi: the week, the window closest to five hours, and the month.
pub fn kimi(v: &Value) -> Option<UsageInfo> {
    let of = |d: &Value| {
        let limit = num(&d["limit"]);
        let used = num(&d["used"]).or_else(|| Some(limit? - num(&d["remaining"])?));
        let at = time(&d["resetTime"]).or_else(|| time(&d["resetAt"]));
        Some((share(used, limit)?, at))
    };
    let minutes = |w: &Value| {
        let unit = w["timeUnit"].as_str().unwrap_or_default().to_uppercase();
        let one = [("HOUR", 60.0), ("DAY", 1440.0), ("SECOND", 1.0 / 60.0)]
            .iter()
            .find(|(name, _)| unit.contains(name))
            .map_or(1.0, |(_, m)| *m);
        num(&w["duration"]).map_or(300.0, |n| n * one)
    };
    let mut u = UsageInfo::default();
    if let Some((pct, at)) = of(&v["usage"]) {
        place(&mut u, 10_080.0, pct, at);
    }
    let short = v["limits"].as_array().into_iter().flatten();
    let short = short
        .filter_map(|l| Some((minutes(&l["window"]), of(&l["detail"])?)))
        .min_by(|a, b| (a.0 - 300.0).abs().total_cmp(&(b.0 - 300.0).abs()));
    if let Some((_, (pct, at))) = short {
        place(&mut u, 300.0, pct, at);
    }
    let month = &v["usages"]["limit_month_total"];
    if let Some(ratio) = num(&month["used_ratio"]) {
        u.long = Some(long(
            WindowKind::Month,
            ratio * 100.0,
            time(&month["reset_time"]),
        ));
    }
    some(u)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The three windows' percentages.
    fn pcts(u: Option<UsageInfo>) -> (Option<f64>, Option<f64>, Option<(WindowKind, f64)>) {
        let u = u.expect("a reading");
        let round = |p: f64| p.round();
        (
            u.five_hour_pct.map(round),
            u.seven_day_pct.map(round),
            u.long.map(|l| (l.kind, l.pct.round())),
        )
    }

    #[test]
    fn claude_and_codex_have_hours_and_a_week() {
        let v = json!({
            "five_hour": { "utilization": 86.0, "resets_at": "2027-01-15T08:00:00Z" },
            "seven_day": { "utilization": 41 }
        });
        let u = claude(&v).unwrap();
        assert_eq!(u.five_hour_resets_at.unwrap().timestamp(), 1_800_000_000);
        assert_eq!(pcts(Some(u)), (Some(86.0), Some(41.0), None));
        let v = json!({ "rate_limit": {
            // A plan with only a week has it in the first place.
            "primary_window": { "used_percent": 62, "limit_window_seconds": 604_800, "reset_at": 1_800_000_000 },
            "secondary_window": null
        }});
        assert_eq!(pcts(codex(&v)), (None, Some(62.0), None));
        let v = json!({ "spend_control": { "individual_limit": { "remaining_percent": 30 } } });
        assert_eq!(
            pcts(codex(&v)),
            (None, None, Some((WindowKind::Month, 70.0)))
        );
    }

    #[test]
    fn cursor_and_copilot_have_a_month() {
        let month = Some((WindowKind::Month, 57.0));
        let v = json!({
            "billingCycleStart": "1798761600000", "billingCycleEnd": "2027-02-01T00:00:00Z",
            "individualUsage": { "plan": { "enabled": false }, "overall": { "used": 57, "limit": 100 } }
        });
        assert_eq!(pcts(cursor(&v)), (None, None, month));
        let v = json!({ "billingCycleStart": 1_800_000_000, "billingCycleEnd": 1_800_604_800,
            "planUsage": { "totalPercentUsed": 57 } });
        assert_eq!(pcts(cursor_period(&v)), (None, Some(57.0), None));
        let v = json!({ "quota_reset_date_utc": "2027-01-01T00:00:00Z",
            "quota_snapshots": { "premium_interactions": { "entitlement": 300, "percent_remaining": 43.0 } } });
        assert_eq!(pcts(copilot(&v)), (None, None, month));
        // No premium requests in this plan: its chats.
        let v = json!({ "quota_snapshots": {
            "premium_interactions": { "entitlement": 0, "percent_remaining": 0 },
            "chat": { "entitlement": 100, "remaining": 43 } } });
        assert_eq!(pcts(copilot(&v)), (None, None, month));
    }

    #[test]
    fn gemini_grok_and_kimi() {
        let v = json!({ "buckets": [
            { "remainingFraction": 0.9, "resetTime": "2027-01-01T00:00:00Z", "modelId": "a" },
            { "remainingFraction": 0.25, "resetTime": "2027-01-01T00:00:00Z", "modelId": "b" }
        ]});
        assert_eq!(
            pcts(gemini(&v)),
            (None, None, Some((WindowKind::Day, 75.0)))
        );
        let v = json!({ "config": { "creditUsagePercent": 12.4 } });
        assert_eq!(pcts(grok(&v)), (None, Some(12.0), None));
        let v = json!({ "monthlyLimit": { "val": "200" }, "used": { "val": 50 } });
        assert_eq!(
            pcts(grok(&v)),
            (None, None, Some((WindowKind::Month, 25.0)))
        );
        let v = json!({
            "usage": { "limit": "100", "remaining": "80" },
            "limits": [
                { "window": { "duration": 1, "timeUnit": "TIME_UNIT_DAY" }, "detail": { "limit": 10, "used": 9 } },
                { "window": { "duration": 5, "timeUnit": "TIME_UNIT_HOUR" }, "detail": { "limit": 10, "used": 3 } }
            ],
            "usages": { "limit_month_total": { "used_ratio": "0.5" } }
        });
        assert_eq!(
            pcts(kimi(&v)),
            (Some(30.0), Some(20.0), Some((WindowKind::Month, 50.0)))
        );
    }

    #[test]
    fn an_answer_without_limits_shows_nothing() {
        for v in [json!({}), json!([]), json!(null), json!({ "error": "x" })] {
            for read in [
                claude,
                codex,
                cursor,
                cursor_period,
                copilot,
                gemini,
                grok,
                kimi,
            ] {
                assert_eq!(read(&v), None, "{v}");
            }
        }
    }
}
