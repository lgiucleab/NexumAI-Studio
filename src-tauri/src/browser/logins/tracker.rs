//! Whether a login the user typed worked: pure rules over what a page answers and the pages a
//! tab goes through. It worked when its form goes away, or when the next page comes without it.
//!
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::vault::{Kept, TEXT_MAX};
use crate::browser::import::sites;
use serde::Deserialize;
use std::fmt;
use std::time::{Duration, Instant};
use tauri::Url;

/// How long the next page gets to show the same form again.
const SETTLE: Duration = Duration::from_millis(2500);
/// How long a login may take through the pages in between (another site's sign-in).
const ATTEMPT_MAX: Duration = Duration::from_secs(120);
/// How long a name typed on a step of its own waits for its password, and how many do.
const NAME_MAX: Duration = Duration::from_secs(300);
const NAMES: usize = 10;
/// The longest answer read, and the longest text naming a form.
const ANSWER_MAX: usize = 64 * 1024;
const FORM_MAX: usize = 1000;

/// What a form is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// The first step of a sign-in: only a name.
    Name,
    Login,
    Signup,
    /// A new password for the old one.
    Change,
}

/// What the user sent with a form.
#[derive(Clone, Deserialize)]
pub struct Sent {
    /// The names of its fields, which tell it from another form.
    pub form: String,
    pub kind: Kind,
    pub username: String,
    /// The new one, where there are two.
    pub password: String,
    /// Whether the form went away since.
    pub gone: bool,
}

/// Never the password: it must not reach a log.
impl fmt::Debug for Sent {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Sent({} {:?})", self.form, self.kind)
    }
}

/// A page's answer to `look`.
#[derive(Debug, Deserialize)]
pub struct Look {
    /// The forms on screen that ask for a password.
    pub forms: Vec<String>,
    pub sent: Option<Sent>,
}

/// A page's answer, checked; none when it makes no sense.
pub fn read(answer: &str) -> Option<Look> {
    if answer.len() > ANSWER_MAX {
        return None;
    }
    let look: Look = serde_json::from_str(answer).ok()?;
    let short = |text: &str, max| text.chars().count() <= max;
    let good = look.sent.as_ref().is_none_or(|s| {
        short(&s.form, FORM_MAX) && short(&s.username, TEXT_MAX) && short(&s.password, TEXT_MAX)
    });
    good.then_some(look)
}

/// Which page a question went to.
#[derive(Debug, Clone)]
pub struct Asked {
    page: u32,
    pub origin: String,
}

/// A login that worked on a page of `origin`.
#[derive(Debug)]
pub struct Worked {
    pub origin: String,
    pub sent: Sent,
}

/// A login sent with a page that was left.
#[derive(Debug)]
struct Attempt {
    login: Worked,
    since: Instant,
    /// When the next page was there; none while it loads.
    ready: Option<Instant>,
}

/// One tab's page and the login under way in it.
#[derive(Debug, Default)]
pub struct Tab {
    /// Counts the pages, so a late answer is known to be the last one's.
    page: u32,
    /// The page's own; none for one that is no site.
    origin: Option<String>,
    loading: bool,
    /// Sent on this page, which is still there, and when.
    sent: Option<(Worked, Instant)>,
    attempt: Option<Attempt>,
}

impl Tab {
    /// The page to ask now. None while the next one loads: which of the two answers can't be
    /// told then, and a page must never speak for another site.
    pub fn ask(&self) -> Option<Asked> {
        let origin = self.origin.clone().filter(|_| !self.loading)?;
        Some(Asked {
            page: self.page,
            origin,
        })
    }

    /// Another page starts to load.
    pub fn started(&mut self) {
        self.loading = true;
        if let Some((login, since)) = self.sent.take() {
            self.attempt = Some(Attempt {
                login,
                since,
                ready: None,
            });
        } else if let Some(attempt) = &mut self.attempt {
            attempt.ready = None;
        }
    }

    /// The page of `origin` is there.
    pub fn finished(&mut self, origin: Option<String>, now: Instant) {
        self.loading = false;
        self.page = self.page.wrapping_add(1);
        self.origin = origin;
        if let Some(attempt) = &mut self.attempt {
            attempt.ready = Some(now);
        }
    }

    /// Takes the answer of the page `asked`; returns a login that is known to have worked.
    pub fn looked(&mut self, asked: Asked, look: Look, now: Instant) -> Option<Worked> {
        let left = self.loading || asked.page != self.page;
        if !left {
            self.sent = None;
        }
        if let Some(sent) = look.sent.filter(|s| s.kind != Kind::Name) {
            let gone = sent.gone;
            let login = Worked {
                origin: asked.origin,
                sent,
            };
            if left {
                self.attempt = Some(Attempt {
                    login,
                    since: now,
                    ready: (!self.loading).then_some(now),
                });
            } else if gone {
                self.attempt = None;
                return Some(login);
            } else {
                self.sent = Some((login, now));
            }
            return None;
        }
        let attempt = self.attempt.as_ref().filter(|_| !left)?;
        let refused = look.forms.contains(&attempt.login.sent.form);
        if refused || now.duration_since(attempt.since) > ATTEMPT_MAX {
            self.attempt = None;
            return None;
        }
        if now.duration_since(attempt.ready?) < SETTLE {
            return None;
        }
        self.attempt.take().map(|a| a.login)
    }
}

/// The names typed on a step of their own, until their password comes.
#[derive(Debug, Default)]
pub struct Names(Vec<(String, String, Instant)>);

/// The site `origin` belongs to: the next step may be on another host of it.
fn site(origin: &str) -> Option<String> {
    sites::of(Url::parse(origin).ok()?.host_str()?)
}

impl Names {
    /// Notes that `username` was typed on `origin`.
    pub fn note(&mut self, origin: &str, username: &str, now: Instant) {
        if let Some(site) = site(origin) {
            self.0.retain(|(of, ..)| *of != site);
            self.0.push((site, username.to_string(), now));
            let extra = self.0.len().saturating_sub(NAMES);
            self.0.drain(..extra);
        }
    }

    /// The name typed for `origin`'s site a moment ago, which is then forgotten.
    pub fn take(&mut self, origin: &str, now: Instant) -> Option<String> {
        self.0
            .retain(|(.., at)| now.duration_since(*at) <= NAME_MAX);
        let site = site(origin)?;
        let at = self.0.iter().position(|(of, ..)| *of == site)?;
        Some(self.0.remove(at).1)
    }
}

/// What to offer for a login that worked.
#[derive(Debug, PartialEq, Eq)]
pub enum Offer {
    /// It is saved already.
    Nothing,
    New,
    /// This saved login has another password.
    Change(String),
}

/// Compares a login that worked with the `saved` ones of its site and profile.
pub fn decide(saved: &[Kept], username: &str, password: &str, kind: Kind) -> Offer {
    if username.is_empty() {
        // Pages that only ask for the password again, or for a new one.
        return if saved.iter().any(|k| k.password == password) {
            Offer::Nothing
        } else if let (Kind::Change, [only]) = (kind, saved) {
            Offer::Change(only.id.clone())
        } else {
            Offer::New
        };
    }
    match saved.iter().find(|k| k.username == username) {
        Some(k) if k.password == password => Offer::Nothing,
        Some(k) => Offer::Change(k.id.clone()),
        None => Offer::New,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What was sent with the form `login|pw`.
    fn sent(gone: bool) -> Option<Sent> {
        Some(Sent {
            form: "login|pw".into(),
            kind: Kind::Login,
            username: "lucia".into(),
            password: "one".into(),
            gone,
        })
    }

    /// An answer with the login form on screen or not, and what was sent.
    fn look(form: bool, sent: Option<Sent>) -> Look {
        let forms = if form {
            vec!["login|pw".into()]
        } else {
            vec![]
        };
        Look { forms, sent }
    }

    /// A tab whose page of a.com is there.
    fn tab() -> Tab {
        let mut tab = Tab::default();
        tab.started();
        tab.finished(Some("https://a.com".into()), Instant::now());
        tab
    }

    /// Looks at the page now, `after` seconds from the start.
    fn poll(tab: &mut Tab, start: Instant, after: u64, look: Look) -> Option<Worked> {
        let asked = tab.ask()?;
        tab.looked(asked, look, start + Duration::from_secs(after))
    }

    #[test]
    fn a_form_that_goes_away_on_the_same_page_worked() {
        let (mut tab, t) = (tab(), Instant::now());
        assert!(poll(&mut tab, t, 0, look(true, sent(false))).is_none());
        let worked = poll(&mut tab, t, 2, look(false, sent(true))).unwrap();
        assert_eq!(worked.origin, "https://a.com");
        assert_eq!(worked.sent.password, "one");
        assert!(poll(&mut tab, t, 4, look(false, None)).is_none());
    }

    #[test]
    fn the_next_page_without_the_form_means_it_worked_for_the_page_before() {
        let (mut tab, t) = (tab(), Instant::now());
        let asked = tab.ask().unwrap();
        tab.started();
        assert!(tab.looked(asked, look(true, sent(false)), t).is_none());
        // Nothing is asked while a page loads: it could be either of the two.
        assert!(tab.ask().is_none());
        tab.finished(Some("https://home.a.com".into()), t);
        assert!(poll(&mut tab, t, 1, look(false, None)).is_none());
        let worked = poll(&mut tab, t, 3, look(false, None)).unwrap();
        assert_eq!(worked.origin, "https://a.com");
    }

    #[test]
    fn what_was_sent_is_known_before_its_page_is_left() {
        let (mut tab, t) = (tab(), Instant::now());
        assert!(poll(&mut tab, t, 0, look(true, sent(false))).is_none());
        tab.started();
        tab.finished(Some("https://home.a.com".into()), t);
        let worked = poll(&mut tab, t, 3, look(false, None)).unwrap();
        assert_eq!(worked.origin, "https://a.com");

        // Refused on its own page, which was left later: it never worked.
        let mut tab = self::tab();
        poll(&mut tab, t, 0, look(true, sent(false)));
        poll(&mut tab, t, 8, look(true, None));
        tab.started();
        tab.finished(Some("https://a.com".into()), t);
        assert!(poll(&mut tab, t, 12, look(false, None)).is_none());
    }

    #[test]
    fn the_same_form_again_means_it_was_refused() {
        let (mut tab, t) = (tab(), Instant::now());
        let asked = tab.ask().unwrap();
        tab.started();
        tab.looked(asked, look(true, sent(false)), t);
        tab.finished(Some("https://a.com".into()), t);
        assert!(poll(&mut tab, t, 1, look(true, None)).is_none());
        assert!(poll(&mut tab, t, 9, look(false, None)).is_none());
    }

    #[test]
    fn an_answer_that_comes_late_still_counts_for_its_own_page() {
        let (mut tab, t) = (tab(), Instant::now());
        let asked = tab.ask().unwrap();
        tab.started();
        tab.finished(Some("https://b.com".into()), t);
        assert!(tab.looked(asked, look(true, sent(false)), t).is_none());
        let worked = poll(&mut tab, t, 3, look(false, None)).unwrap();
        assert_eq!(worked.origin, "https://a.com");
    }

    #[test]
    fn a_page_in_between_waits_for_the_last_one_but_not_for_ever() {
        let (mut tab, t) = (tab(), Instant::now());
        let asked = tab.ask().unwrap();
        tab.started();
        tab.looked(asked, look(true, sent(false)), t);
        tab.finished(Some("https://sso.com".into()), t);
        tab.started();
        tab.finished(Some("https://a.com".into()), t + Duration::from_secs(5));
        assert!(poll(&mut tab, t, 6, look(false, None)).is_none());
        assert!(poll(&mut tab, t, 8, look(false, None)).is_some());

        let mut tab = self::tab();
        let asked = tab.ask().unwrap();
        tab.started();
        tab.looked(asked, look(true, sent(false)), t);
        tab.finished(Some("https://a.com".into()), t + Duration::from_secs(300));
        assert!(poll(&mut tab, t, 303, look(false, None)).is_none());
    }

    #[test]
    fn a_page_that_is_no_site_is_never_asked() {
        let mut tab = Tab::default();
        assert!(tab.ask().is_none());
        tab.finished(None, Instant::now());
        assert!(tab.ask().is_none());
    }

    #[test]
    fn a_name_from_the_step_before_is_used_once_and_for_its_site() {
        let (mut names, t) = (Names::default(), Instant::now());
        names.note("https://login.a.com", "lucia", t);
        assert_eq!(names.take("https://b.com", t), None);
        assert_eq!(names.take("https://a.com", t).as_deref(), Some("lucia"));
        assert_eq!(names.take("https://a.com", t), None);
        names.note("https://a.com", "lucia", t);
        assert_eq!(
            names.take("https://a.com", t + Duration::from_secs(301)),
            None
        );
    }

    #[test]
    fn what_is_saved_already_is_not_offered_again() {
        let kept = |id: &str, username: &str, password: &str| Kept {
            id: id.into(),
            username: username.into(),
            password: password.into(),
        };
        let one = [kept("1", "lucia", "one")];
        assert_eq!(decide(&one, "lucia", "one", Kind::Login), Offer::Nothing);
        assert_eq!(
            decide(&one, "lucia", "two", Kind::Login),
            Offer::Change("1".into())
        );
        assert_eq!(decide(&one, "work", "one", Kind::Login), Offer::New);
        // Without a name: the password tells, or the only login when it is being changed.
        assert_eq!(decide(&one, "", "one", Kind::Login), Offer::Nothing);
        assert_eq!(decide(&one, "", "two", Kind::Login), Offer::New);
        assert_eq!(
            decide(&one, "", "two", Kind::Change),
            Offer::Change("1".into())
        );
        let two = [kept("1", "lucia", "one"), kept("2", "work", "x")];
        assert_eq!(decide(&two, "", "two", Kind::Change), Offer::New);
    }

    #[test]
    fn an_answer_that_makes_no_sense_is_dropped() {
        assert!(read("null").is_none());
        assert!(read(r#"{"forms":[],"sent":{"form":1}}"#).is_none());
        let long = "x".repeat(1001);
        let json = |username: &str, password: &str| {
            serde_json::json!({"forms": [], "sent": {
                "form": "a", "kind": "login", "username": username, "password": password, "gone": true,
            }})
            .to_string()
        };
        // A cut password would be a wrong one.
        assert!(read(&json("a", &long)).is_none());
        assert!(read(&json(&long, "a")).is_none());
        assert!(read(&json("a", "b")).unwrap().sent.is_some());
        assert!(!format!("{:?}", read(&json("a", "hunter2"))).contains("hunter2"));
    }
}
