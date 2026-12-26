//! What a terminal shows, kept beside its program so that an app that opens later sees it as it
//! was: the lines above, the screen, the cursor and what the program turned on (Phase 5 row 1).

use alacritty_terminal::Term;
use alacritty_terminal::event::{Event, EventListener};
use alacritty_terminal::grid::{Dimensions, Grid};
use alacritty_terminal::index::{Column, Line, Point};
use alacritty_terminal::term::cell::{Cell, Flags, Hyperlink};
use alacritty_terminal::term::{Config, TermMode};
use alacritty_terminal::vte::ansi::{Color, CursorShape, NamedColor, Processor};
use std::fmt::Write;
use std::sync::{Arc, Mutex};

/// How many lines above the screen are kept.
const LINES: usize = 5000;
/// The longest unfinished escape sequence that is handed on; a longer one (a picture) is lost.
const LONGEST_TAIL: usize = 64 * 1024;

/// Columns and rows.
struct Size(u16, u16);

impl Dimensions for Size {
    fn total_lines(&self) -> usize {
        self.screen_lines()
    }
    fn screen_lines(&self) -> usize {
        self.1.max(1).into()
    }
    fn columns(&self) -> usize {
        self.0.max(2).into()
    }
}

/// What the screen itself says: answers for the program, and the window's title.
#[derive(Default)]
struct Said {
    answers: String,
    title: Option<String>,
}

/// Hears it.
#[derive(Clone, Default)]
struct Ear(Arc<Mutex<Said>>);

impl EventListener for Ear {
    fn send_event(&self, event: Event) {
        let mut said = self.0.lock().unwrap();
        match event {
            Event::PtyWrite(text) => said.answers.push_str(&text),
            Event::Title(title) => said.title = Some(title),
            Event::ResetTitle => said.title = None,
            _ => {}
        }
    }
}

/// Ends what a program may have turned on: the other screen, looks, keys, the mouse, a hidden
/// cursor and the title.
const OFF: &[u8] = b"\x1b[?1049l\x1b[0m\x1b[?1l\x1b>\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1005l\
\x1b[?1006l\x1b[?1004l\x1b[?2004l\x1b[4l\x1b[20l\x1b[?25h\x1b[?7h\x1b[<9u\x1b[0 q\x1b]2;\x07";

/// A terminal's screen, without a window.
pub struct Screen {
    term: Term<Ear>,
    parser: Processor,
    ear: Ear,
    /// The start of a sequence whose end did not come yet.
    tail: Vec<u8>,
}

impl Screen {
    /// An empty one.
    pub fn new(cols: u16, rows: u16) -> Self {
        let ear = Ear::default();
        let config = Config {
            scrolling_history: LINES,
            kitty_keyboard: true,
            ..Config::default()
        };
        Self {
            term: Term::new(config, &Size(cols, rows), ear.clone()),
            parser: Processor::new(),
            ear,
            tail: vec![],
        }
    }

    /// One of this size that shows `text`, which [`Self::text_within`] gave. When the program was
    /// cut off (`lost`), what it had turned on is off again and the cursor starts a line: another
    /// program takes its place.
    pub fn again((cols, rows): (u16, u16), text: &[u8], lost: bool) -> Self {
        let mut it = Self::new(cols, rows);
        it.print(text);
        if lost {
            // Half a sequence at the end would swallow what follows.
            it.tail.clear();
            it.parser = Processor::new();
            it.print(OFF);
            if it.term.grid().cursor.point.column.0 > 0 {
                it.print(b"\r\n");
            }
        }
        it
    }

    /// Takes in what the program printed. Returns what a terminal answers to it, which is for the
    /// program when no window is there to answer.
    pub fn print(&mut self, bytes: &[u8]) -> String {
        self.parser.advance(&mut self.term, bytes);
        self.tail.extend_from_slice(bytes);
        let whole = unfinished(&self.tail);
        self.tail.drain(..whole);
        if self.tail.len() > LONGEST_TAIL {
            self.tail.clear();
        }
        std::mem::take(&mut self.ear.0.lock().unwrap().answers)
    }

    /// Gives it another size; its lines wrap anew.
    pub fn resize(&mut self, cols: u16, rows: u16) {
        self.term.resize(Size(cols, rows));
    }

    /// Columns and rows.
    pub fn size(&self) -> (u16, u16) {
        let g = self.term.grid();
        (g.columns() as u16, g.screen_lines() as u16)
    }

    /// What brings an empty terminal of the same size to where this one is, in at most `limit`
    /// bytes: with fewer of the lines above when they are too many.
    pub fn text_within(&mut self, limit: usize) -> Vec<u8> {
        let mut above = LINES;
        loop {
            let text = self.text(above);
            if text.len() <= limit || above == 0 {
                return text;
            }
            above /= 4;
        }
    }

    /// That, with `above` lines above the screen.
    /// shortcut: without a scrolling region or changed palette left on, until a program needs them
    fn text(&mut self, above: usize) -> Vec<u8> {
        // A frame the program is in the middle of drawing: what there is of it.
        self.parser.stop_sync(&mut self.term);
        let mut out = String::new();
        if let Some(title) = &self.ear.0.lock().unwrap().title {
            let _ = write!(out, "\x1b]2;{title}\x07");
        }
        if self.term.mode().contains(TermMode::ALT_SCREEN) {
            // Going back to the main screen wipes the other one, so that is put back after.
            let other = self.term.grid().clone();
            self.term.swap_alt();
            lines(&mut out, self.term.grid(), above);
            cursor(&mut out, self.term.grid());
            self.term.swap_alt();
            *self.term.grid_mut() = other;
            out.push_str("\x1b[0m\x1b[?1049h");
            screen(&mut out, self.term.grid());
        } else {
            lines(&mut out, self.term.grid(), above);
        }
        self.modes(&mut out);
        cursor(&mut out, self.term.grid());
        let mut out = out.into_bytes();
        out.extend_from_slice(&self.tail);
        out
    }

    /// What the program turned on or off.
    fn modes(&self, out: &mut String) {
        let mode = *self.term.mode();
        for (flag, on) in [
            (TermMode::APP_CURSOR, "\x1b[?1h"),
            (TermMode::APP_KEYPAD, "\x1b="),
            (TermMode::MOUSE_REPORT_CLICK, "\x1b[?1000h"),
            (TermMode::MOUSE_DRAG, "\x1b[?1002h"),
            (TermMode::MOUSE_MOTION, "\x1b[?1003h"),
            (TermMode::UTF8_MOUSE, "\x1b[?1005h"),
            (TermMode::SGR_MOUSE, "\x1b[?1006h"),
            (TermMode::FOCUS_IN_OUT, "\x1b[?1004h"),
            (TermMode::BRACKETED_PASTE, "\x1b[?2004h"),
            (TermMode::INSERT, "\x1b[4h"),
            (TermMode::LINE_FEED_NEW_LINE, "\x1b[20h"),
        ] {
            if mode.contains(flag) {
                out.push_str(on);
            }
        }
        if !mode.contains(TermMode::SHOW_CURSOR) {
            out.push_str("\x1b[?25l");
        }
        if !mode.contains(TermMode::LINE_WRAP) {
            out.push_str("\x1b[?7l");
        }
        let keys = [
            TermMode::DISAMBIGUATE_ESC_CODES,
            TermMode::REPORT_EVENT_TYPES,
            TermMode::REPORT_ALTERNATE_KEYS,
            TermMode::REPORT_ALL_KEYS_AS_ESC,
            TermMode::REPORT_ASSOCIATED_TEXT,
        ];
        let keys = keys.iter().enumerate();
        let keys: u8 = keys.map(|(n, k)| u8::from(mode.contains(*k)) << n).sum();
        if keys > 0 {
            let _ = write!(out, "\x1b[>{keys}u");
        }
        let style = self.term.cursor_style();
        let shape = match style.shape {
            CursorShape::Underline => 3,
            CursorShape::Beam => 5,
            _ => 1,
        };
        // The app's own cursor stays, unless the program chose one.
        if style != Config::default().default_cursor_style {
            let _ = write!(out, "\x1b[{} q", shape + u8::from(!style.blinking));
        }
    }
}

/// The screen with `above` lines before it, the oldest first: that scrolls them out of it again.
fn lines(out: &mut String, grid: &Grid<Cell>, above: usize) {
    let (top, bottom) = (grid.topmost_line().0, grid.bottommost_line().0);
    let top = top.max(-(above as i32));
    let mut wrapped = false;
    for n in top..=bottom {
        if n > top && !wrapped {
            out.push_str("\r\n");
        }
        // A line that goes on from the one above needs something to go on with.
        let next = row(out, grid, Line(n), usize::from(wrapped));
        wrapped = next && n < bottom;
    }
}

/// The screen alone, each line at its place: writing its last cell must not scroll it.
fn screen(out: &mut String, grid: &Grid<Cell>) {
    for n in 0..grid.screen_lines() {
        let _ = write!(out, "\x1b[{}H", n + 1);
        row(out, grid, Line(n as i32), 0);
    }
}

/// One line up to its last used cell, but at least `min` cells; whether the next one goes on.
fn row(out: &mut String, grid: &Grid<Cell>, line: Line, min: usize) -> bool {
    let cells = &grid[line];
    let columns = grid.columns();
    let goes_on = cells[Column(columns - 1)].flags.contains(Flags::WRAPLINE);
    let empty = Cell::default();
    let used = (0..columns).rev().find(|c| cells[Column(*c)] != empty);
    let used = if goes_on {
        columns
    } else {
        used.map_or(0, |c| c + 1)
    };
    let mut pen = String::new();
    let mut link = None;
    for c in 0..used.max(min) {
        let cell = &cells[Column(c)];
        if cell
            .flags
            .intersects(Flags::WIDE_CHAR_SPACER | Flags::LEADING_WIDE_CHAR_SPACER)
        {
            continue;
        }
        let to = cell.hyperlink();
        if to != link {
            point_to(out, to.as_ref());
            link = to;
        }
        let next = look(cell);
        if next != pen {
            let _ = write!(out, "\x1b[0{next}m");
            pen = next;
        }
        out.push(cell.c);
        out.extend(cell.zerowidth().into_iter().flatten());
    }
    if link.is_some() {
        point_to(out, None);
    }
    if !pen.is_empty() {
        out.push_str("\x1b[0m");
    }
    goes_on
}

/// Makes what follows a link, or no more.
fn point_to(out: &mut String, link: Option<&Hyperlink>) {
    let _ = match link {
        Some(l) => write!(out, "\x1b]8;id={};{}\x1b\\", l.id(), l.uri()),
        None => write!(out, "\x1b]8;;\x1b\\"),
    };
}

/// How a cell looks, as what follows `ESC[0`.
fn look(cell: &Cell) -> String {
    let mut to = String::new();
    for (flag, code) in [
        (Flags::BOLD, ";1"),
        (Flags::DIM, ";2"),
        (Flags::ITALIC, ";3"),
        (Flags::UNDERLINE, ";4"),
        (Flags::DOUBLE_UNDERLINE, ";4:2"),
        (Flags::UNDERCURL, ";4:3"),
        (Flags::DOTTED_UNDERLINE, ";4:4"),
        (Flags::DASHED_UNDERLINE, ";4:5"),
        (Flags::INVERSE, ";7"),
        (Flags::HIDDEN, ";8"),
        (Flags::STRIKEOUT, ";9"),
    ] {
        if cell.flags.contains(flag) {
            to.push_str(code);
        }
    }
    color(&mut to, 38, cell.fg);
    color(&mut to, 48, cell.bg);
    if let Some(c) = cell.underline_color() {
        color(&mut to, 58, c);
    }
    to
}

/// A color for text (38), its background (48) or its underline (58); the usual one is not named.
fn color(to: &mut String, what: u8, color: Color) {
    let _ = match color {
        Color::Named(NamedColor::Foreground | NamedColor::Background) => Ok(()),
        Color::Named(c) if what < 58 && (c as u8) < 8 => write!(to, ";{}", what - 8 + c as u8),
        Color::Named(c) if what < 58 && (c as usize) < 16 => {
            write!(to, ";{}", what + 44 + c as u8)
        }
        Color::Named(c) if (c as usize) < 16 => write!(to, ";{what};5;{}", c as usize),
        Color::Named(_) => Ok(()),
        Color::Indexed(n) => write!(to, ";{what};5;{n}"),
        Color::Spec(c) => write!(to, ";{what};2;{};{};{}", c.r, c.g, c.b),
    };
}

/// Puts the cursor where it is, with what it writes in and the place the program saved.
fn cursor(out: &mut String, grid: &Grid<Cell>) {
    let to = |out: &mut String, at: Point| {
        let _ = write!(out, "\x1b[{};{}H", at.line.0 + 1, at.column.0 + 1);
    };
    to(out, grid.saved_cursor.point);
    out.push_str("\x1b7");
    let at = grid.cursor.point;
    to(out, at);
    if grid.cursor.input_needs_wrap {
        // Behind the last cell: only writing that cell again gets there.
        let cell = &grid[at];
        if cell.flags.contains(Flags::WIDE_CHAR_SPACER) {
            to(out, Point::new(at.line, at.column - 1));
            let _ = write!(
                out,
                "\x1b[0{}m{}",
                look(&grid[at.line][at.column - 1]),
                grid[at.line][at.column - 1].c
            );
        } else {
            let _ = write!(out, "\x1b[0{}m{}", look(cell), cell.c);
        }
    }
    let pen = &grid.cursor.template;
    let _ = write!(out, "\x1b[0{}m", look(pen));
    if let Some(link) = pen.hyperlink() {
        point_to(out, Some(&link));
    }
}

/// Where the sequence or character starts that `bytes` end in the middle of; their length when
/// they end whole.
fn unfinished(bytes: &[u8]) -> usize {
    let Some(esc) = bytes.iter().rposition(|b| *b == 0x1b) else {
        return cut_character(bytes);
    };
    // The first half of the two bytes that end a longer one.
    let start = if esc + 1 == bytes.len() {
        string_start(&bytes[..esc]).unwrap_or(esc)
    } else {
        esc
    };
    let rest = &bytes[start + 1..];
    let whole = match rest.first() {
        None => false,
        Some(b'[') => rest[1..].iter().any(|b| (0x40..=0x7e).contains(b)),
        Some(b']') => rest.contains(&0x07),
        Some(b'P' | b'X' | b'^' | b'_') => false,
        Some(b) if (0x20..0x30).contains(b) => rest.len() > 1,
        Some(_) => true,
    };
    if whole { cut_character(bytes) } else { start }
}

/// Where a string sequence (a title, a link, a picture) starts that nothing ended yet.
fn string_start(bytes: &[u8]) -> Option<usize> {
    let esc = bytes.iter().rposition(|b| *b == 0x1b)?;
    let rest = &bytes[esc + 1..];
    let string = matches!(rest.first(), Some(b']' | b'P' | b'X' | b'^' | b'_'));
    (string && !(rest[0] == b']' && rest.contains(&0x07))).then_some(esc)
}

/// Where a character starts whose last bytes are missing; the length when none is cut.
fn cut_character(bytes: &[u8]) -> usize {
    let last = bytes.len().saturating_sub(3);
    let Some(lead) = bytes[last..].iter().rposition(|b| *b >= 0xc0) else {
        return bytes.len();
    };
    let lead = last + lead;
    let len = match bytes[lead] {
        0xf0.. => 4,
        0xe0.. => 3,
        _ => 2,
    };
    if lead + len > bytes.len() {
        lead
    } else {
        bytes.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every line of the shown screen as text, with its looks, and where one goes on in the next.
    fn cells(s: &Screen) -> Vec<String> {
        let g = s.term.grid();
        let alone = s.term.mode().contains(TermMode::ALT_SCREEN);
        let one = |l| {
            let mut text = String::new();
            for c in 0..g.columns() {
                let cell = &g[Line(l)][Column(c)];
                let mut flags = cell.flags;
                flags.set(Flags::WRAPLINE, flags.contains(Flags::WRAPLINE) && !alone);
                let _ = write!(text, "{}", cell.c);
                text.extend(cell.zerowidth().into_iter().flatten());
                let link = cell.hyperlink().map(|l| l.uri().to_owned());
                if !flags.is_empty() || !look(cell).is_empty() || link.is_some() {
                    let _ = write!(text, "<{flags:?}{}{link:?}>", look(cell));
                }
            }
            text
        };
        (g.topmost_line().0..=g.bottommost_line().0)
            .map(one)
            .collect()
    }

    /// Prints `said`, takes the text, prints that in an empty one: both have to be the same, and
    /// stay so when both get `then`.
    fn same_after(said: &[u8], then: &[u8]) -> Screen {
        let mut a = Screen::new(20, 5);
        for piece in said.chunks(7) {
            a.print(piece);
        }
        let mut b = Screen::new(20, 5);
        b.print(&a.text(LINES));
        for more in [&b""[..], then] {
            a.print(more);
            b.print(more);
            assert_eq!(cells(&a), cells(&b), "{:?}", String::from_utf8_lossy(said));
            let (ga, gb) = (a.term.grid(), b.term.grid());
            assert_eq!(ga.cursor.point, gb.cursor.point);
            assert_eq!(ga.cursor.input_needs_wrap, gb.cursor.input_needs_wrap);
            assert_eq!(look(&ga.cursor.template), look(&gb.cursor.template));
            assert_eq!(a.term.mode(), b.term.mode());
            assert_eq!(a.term.cursor_style(), b.term.cursor_style());
        }
        b
    }

    #[test]
    fn a_screen_comes_back_as_it_was() {
        let long: String = (0..40).map(|n| format!("line {n}\r\n")).collect();
        same_after(long.as_bytes(), b"next\r\n");
        same_after(
            b"\x1b[31mred \x1b[1;44mbold\x1b[0m plain \x1b[38;2;1;2;3mrgb",
            b"x",
        );
        same_after(b"\x1b[4:3;58;5;9mwave\x1b[0m \x1b[7;9mout", b"x");
        // A line longer than the screen is wide, one that fits exactly, and an empty end.
        same_after(b"0123456789012345678901234567890\r\n", b"more");
        same_after(b"01234567890123456789", b"wraps here");
        same_after(b"01234567890123456789\r\n\r\nb", b"c");
        same_after("wide \u{4f60}\u{597d}\u{4f60}\u{597d}\u{4f60}\u{597d}\u{4f60}\u{597d}\u{4f60} e\u{301}".as_bytes(), b"x");
        same_after(
            b"a\x1b]8;id=1;https://example.com\x1b\\link\x1b]8;;\x1b\\b",
            b"x",
        );
        same_after(b"\x1b[41m\x1b[2J\x1b[Hcolored to the end", b"x");
        // Wrapped, then its second line wiped.
        same_after(b"0123456789012345678901234\x1b[2K\r\nend", b"x");
    }

    #[test]
    fn what_the_program_turned_on_stays_on() {
        same_after(
            b"\x1b[?1h\x1b=\x1b[?1002h\x1b[?1006h\x1b[?1004h\x1b[?2004h\x1b[?25l\x1b[5 q",
            b"x",
        );
        same_after(b"\x1b[>1ukitty", b"\x1b[<uoff");
        same_after(b"\x1b[3;4H\x1b7\x1b[Hhome", b"\x1b8back");
    }

    #[test]
    fn a_program_that_fills_the_screen_leaves_the_lines_below_it() {
        let vim = b"one\r\ntwo\r\n$ vim\x1b[?1049h\x1b[H\x1b[44m~ file            20\r\n~\x1b[5;1Hstatus line is full!";
        let mut b = same_after(vim, b"\x1b[H!");
        b.print(b"\x1b[?1049l");
        let text = String::from_utf8(b.text(LINES)).unwrap();
        assert!(
            text.contains("one\r\ntwo\r\n$ vim") && !text.contains("status"),
            "{text:?}"
        );
    }

    #[test]
    fn a_sequence_cut_in_two_is_finished_by_the_next_piece() {
        for whole in [
            "\x1b[31mred",
            "\x1b]2;title\x1b\\x",
            "\x1b]2;title\x07x",
            "\u{4f60}x",
            "\x1b(Bx",
            "\x1bM",
            "\x1b]8;;http://a\x1b\\x",
        ] {
            let bytes = whole.as_bytes();
            for cut in 0..bytes.len() {
                let (mut a, mut b) = (Screen::new(20, 5), Screen::new(20, 5));
                a.print(b"first ");
                a.print(&bytes[..cut]);
                b.print(&a.text(LINES));
                a.print(&bytes[cut..]);
                b.print(&bytes[cut..]);
                assert_eq!(cells(&a), cells(&b), "{whole:?} cut at {cut}");
            }
        }
    }

    #[test]
    fn it_answers_as_a_terminal_and_keeps_the_title() {
        let mut s = Screen::new(20, 5);
        assert_eq!(s.print(b"ab\x1b[6n"), "\x1b[1;3R");
        assert_eq!(s.print(b"c"), "");
        s.print(b"\x1b]2;my title\x07");
        assert!(
            String::from_utf8(s.text(LINES))
                .unwrap()
                .contains("\x1b]2;my title\x07")
        );
        s.resize(10, 3);
        assert_eq!(s.size(), (10, 3));
        for n in 0..5000 {
            s.print(format!("{n}\r\n").as_bytes());
        }
        let short = String::from_utf8(s.text_within(2000)).unwrap();
        assert!(short.len() <= 2000 && short.contains("4999") && !short.contains("\n4000\r"));
    }
}
