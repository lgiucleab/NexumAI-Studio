//! Design Mode: point at a page and tell an agent. `design.js` runs in the page only while the
//! user has it on, and the interface asks it what was picked; `browser_picture` takes a picture
//! of the page as it is shown. A page can answer anything, so every text it returns is cut to a
//! length and stripped of control characters here, and is only ever shown or sent as text.
//!
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::{ask, engine_of, failed};
use crate::commands::ApiError;
use serde::{Deserialize, Deserializer, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Url};

/// What Design Mode does next in a page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
#[serde(rename = "DesignStep")]
pub enum Step {
    /// Says what is picked, starting Design Mode if it is off.
    Look,
    /// Picks the last element's parent instead, or goes back down.
    Parent,
    Child,
    /// The next click adds to what is picked.
    More,
    /// Picks nothing.
    Clear,
    /// Takes the outlines off for a picture, and puts them back.
    Hide,
    Show,
    /// Turns Design Mode off and removes everything of it from the page.
    Stop,
}

/// Where an element is in the visible part of its page, in the page's own points.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename = "DesignRect")]
pub struct Area {
    #[serde(deserialize_with = "whole")]
    #[specta(type = i32)]
    x: i32,
    #[serde(deserialize_with = "whole")]
    #[specta(type = i32)]
    y: i32,
    #[serde(deserialize_with = "whole")]
    #[specta(type = i32)]
    width: i32,
    #[serde(deserialize_with = "whole")]
    #[specta(type = i32)]
    height: i32,
}

/// An element the user picked, as its page describes it.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename = "DesignElement")]
pub struct Element {
    tag: String,
    /// Finds it again; ">>>" goes into a web component.
    selector: String,
    /// What a screen reader calls it.
    name: String,
    text: String,
    html: String,
    /// The React components around it, outermost first.
    components: String,
    /// Its file, and line when known, on a dev server.
    source: String,
    styles: Vec<(String, String)>,
    nearby: Vec<String>,
    rect: Area,
}

/// What a page answers to a step.
#[derive(Debug, Clone, Deserialize)]
struct Told {
    seq: u32,
    escaped: bool,
    #[serde(deserialize_with = "whole")]
    width: i32,
    #[serde(deserialize_with = "whole")]
    height: i32,
    elements: Option<Vec<Element>>,
}

/// Where Design Mode stands in a page.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename = "DesignView")]
pub struct View {
    /// The page's address without its query, which may hold a token.
    url: String,
    /// Changes with what is picked.
    seq: u32,
    /// Whether Esc was pressed in the page since the last step.
    escaped: bool,
    /// The visible part of the page, in its own points.
    width: i32,
    height: i32,
    /// What is picked; none when it hasn't changed since the `seen` one.
    elements: Option<Vec<Element>>,
}

/// The longest answer read: the most elements at their full size fit several times.
const ANSWER_MAX: usize = 1024 * 1024;
/// Most elements in one pick, and most notes with a pin.
const ELEMENTS: usize = 10;
const PINS: usize = 20;
/// The longest selector.
const SELECTOR: usize = 700;
/// How long the outlines get to go before the picture is taken.
const REPAINT: Duration = Duration::from_millis(80);
/// How long a page gets to draw its picture.
const PICTURE: Duration = Duration::from_secs(5);

/// A page's number as a whole one.
fn whole<'de, D: Deserializer<'de>>(d: D) -> Result<i32, D::Error> {
    // Too large a number becomes the largest there is.
    f64::deserialize(d).map(|v| v.round() as i32)
}

/// At most `max` characters of `text`, without control characters but line breaks and tabs.
fn plain(text: &str, max: usize) -> String {
    text.chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .take(max)
        .collect()
}

impl Element {
    /// The element with every text cut to its length.
    fn checked(self) -> Self {
        Self {
            tag: plain(&self.tag, 60),
            selector: plain(&self.selector, SELECTOR),
            name: plain(&self.name, 200),
            text: plain(&self.text, 201),
            html: plain(&self.html, 4097),
            components: plain(&self.components, 500),
            source: plain(&self.source, 500),
            styles: self
                .styles
                .iter()
                .take(20)
                .map(|(name, value)| (plain(name, 40), plain(value, 201)))
                .collect(),
            nearby: self.nearby.iter().take(4).map(|t| plain(t, 200)).collect(),
            rect: self.rect,
        }
    }
}

/// The script that does `step` in a page: `seen` is the last `seq` known, `pins` the selectors
/// of the notes on this page.
fn script(step: Step, seen: Option<u32>, pins: &[String]) -> String {
    let pins: Vec<String> = pins.iter().take(PINS).map(|s| plain(s, SELECTOR)).collect();
    // JSON is valid JavaScript, so nothing a page named can end a string and run.
    let args = serde_json::json!([step, seen, pins]);
    format!("({})(...{args})", include_str!("design.js"))
}

/// `url` without what may hold a token or a password.
fn bare(mut url: Url) -> String {
    url.set_query(None);
    url.set_fragment(None);
    let _ = url.set_username("");
    let _ = url.set_password(None);
    url.to_string()
}

/// A page's answer at `url`, checked; none when it makes no sense.
fn view(answer: &str, url: Url) -> Option<View> {
    if answer.len() > ANSWER_MAX {
        return None;
    }
    let told: Told = serde_json::from_str(answer).ok()?;
    Some(View {
        url: bare(url),
        seq: told.seq,
        escaped: told.escaped,
        width: told.width,
        height: told.height,
        elements: told.elements.map(|all| {
            all.into_iter()
                .take(ELEMENTS)
                .map(Element::checked)
                .collect()
        }),
    })
}

/// Does `step` of Design Mode in `tab`'s page and says where it stands; none while the page
/// can't answer (it is loading).
#[tauri::command]
pub async fn browser_design(
    app: AppHandle,
    tab: String,
    step: Step,
    seen: Option<u32>,
    pins: Vec<String>,
) -> Result<Option<View>, ApiError> {
    let Some(answer) = ask(&app, &tab, &script(step, seen, &pins)).await else {
        return Ok(None);
    };
    let page = engine_of(&app, &tab).and_then(|e| e.status(&app, &tab));
    Ok(page.and_then(|(url, _)| view(&answer, url)))
}

/// Takes a picture made in a page as PNG bytes; none when it couldn't be made.
pub type Picture = Box<dyn Fn(Option<Vec<u8>>) + Send>;

/// A PNG picture of the visible part of `tab`'s page, without Design Mode's outlines.
#[tauri::command]
pub async fn browser_picture(
    app: AppHandle,
    tab: String,
) -> Result<tauri::ipc::Response, ApiError> {
    let engine = engine_of(&app, &tab).ok_or_else(|| failed("the page is not open"))?;
    ask(&app, &tab, &script(Step::Hide, None, &[])).await;
    tokio::time::sleep(REPAINT).await;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = Mutex::new(Some(tx));
    let made: Picture = Box::new(move |png| {
        if let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = tx.send(png);
        }
    });
    let taken = engine.picture(&app, &tab, made);
    let png = match taken {
        Ok(()) => tokio::time::timeout(PICTURE, rx).await,
        Err(_) => Ok(Ok(None)),
    };
    ask(&app, &tab, &script(Step::Show, None, &[])).await;
    match png {
        Ok(Ok(Some(png))) => Ok(tauri::ipc::Response::new(png)),
        _ => Err(failed("the page gave no picture")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An answer with one element whose `field` is `value`.
    fn answer(field: &str, value: serde_json::Value) -> String {
        let mut element = serde_json::json!({
            "tag": "button", "selector": "button.buy", "name": "Buy", "text": "Buy", "html": "<button>",
            "components": "", "source": "", "styles": [["color", "red"]], "nearby": [],
            "rect": {"x": 1.4, "y": -2.6, "width": 1e30, "height": 3},
        });
        element[field] = value;
        serde_json::json!({
            "seq": 1, "escaped": false, "width": 800, "height": 600.5, "elements": [element],
        })
        .to_string()
    }

    fn page() -> Url {
        Url::parse("https://me:pw@a.com/pricing?token=abc#x").unwrap()
    }

    #[test]
    fn a_page_can_not_return_more_than_its_share() {
        let long = serde_json::json!("x".repeat(50_000));
        let element = |field| {
            view(&answer(field, long.clone()), page())
                .unwrap()
                .elements
                .unwrap()[0]
                .clone()
        };
        assert_eq!(element("html").html.len(), 4097);
        assert_eq!(element("selector").selector.len(), SELECTOR);
        assert_eq!(element("source").source.len(), 500);
        let styles = serde_json::json!(vec![["a", "b"]; 500]);
        let view = view(&answer("styles", styles), page()).unwrap();
        assert_eq!(view.elements.unwrap()[0].styles.len(), 20);
        assert!(super::view(&"x".repeat(ANSWER_MAX + 1), page()).is_none());
    }

    #[test]
    fn what_makes_no_sense_is_dropped_and_control_characters_go() {
        assert!(view("null", page()).is_none());
        assert!(view(r#"{"seq":"1"}"#, page()).is_none());
        assert!(view(&answer("tag", serde_json::json!(7)), page()).is_none());
        let text = view(
            &answer("text", serde_json::json!("a\u{1b}[31m\r\nb")),
            page(),
        )
        .unwrap();
        let element = &text.elements.unwrap()[0];
        assert_eq!(element.text, "a[31m\nb");
        assert_eq!(
            (element.rect.x, element.rect.y, element.rect.width),
            (1, -3, i32::MAX)
        );
    }

    #[test]
    fn the_address_loses_what_may_be_secret() {
        let view = view(&answer("tag", serde_json::json!("a")), page()).unwrap();
        assert_eq!(view.url, "https://a.com/pricing");
    }

    #[test]
    fn a_selector_a_page_chose_can_not_run_in_the_next_one() {
        let js = script(Step::Look, Some(3), &[r#""]);alert(1);(["#.to_string()]);
        assert!(
            js.ends_with(r#")(...["look",3,["\"]);alert(1);(["]])"#),
            "{js}"
        );
    }
}
