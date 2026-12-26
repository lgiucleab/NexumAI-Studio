//! Saved logins as a CSV file: read from what other browsers and password managers export, and
//! written the way Chrome does.
//!
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::vault::{Row, TEXT_MAX, origin_of};

/// The most logins read from one file.
const ROWS_MAX: usize = 10_000;

/// What the columns are called, best first.
const URL: [&str; 6] = [
    "url",
    "website",
    "origin",
    "hostname",
    "login_uri",
    "login url",
];
const USERNAME: [&str; 6] = [
    "username",
    "user",
    "login",
    "account",
    "login_username",
    "email",
];
const PASSWORD: [&str; 2] = ["password", "login_password"];

/// The records of `text`: quoted fields may hold commas, line breaks and doubled quotes. None
/// in place of one with text after a closing quote. None at all when a quote is never closed:
/// it may have swallowed any number of rows.
fn records(text: &str) -> Option<Vec<Option<Vec<String>>>> {
    let mut all = Vec::new();
    let (mut record, mut field) = (Vec::new(), String::new());
    let (mut quoted, mut closed, mut broken) = (false, false, false);
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '"' if quoted && chars.peek() == Some(&'"') => {
                chars.next();
                field.push('"');
            }
            '"' if quoted => (quoted, closed) = (false, true),
            _ if quoted => field.push(ch),
            '"' if field.is_empty() && !closed => quoted = true,
            ',' | '\n' | '\r' => {
                record.push(std::mem::take(&mut field));
                closed = false;
                if ch != ',' {
                    let whole = std::mem::take(&mut record);
                    // A line without anything is no record.
                    if broken || whole.len() > 1 || !whole[0].is_empty() {
                        all.push((!broken).then_some(whole));
                    }
                    broken = false;
                }
            }
            ' ' | '\t' if closed => {}
            _ if closed => broken = true,
            _ => field.push(ch),
        }
    }
    if quoted {
        return None;
    }
    if !field.is_empty() || !record.is_empty() || broken {
        record.push(field);
        all.push((!broken).then_some(record));
    }
    Some(all)
}

/// The logins of a CSV file and how many of its rows could not be read; the code of the error
/// when it is not such a file.
pub fn read(text: &str) -> Result<(Vec<Row>, u32), &'static str> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut all = records(text).ok_or("browser.logins_file")?.into_iter();
    let head: Vec<String> = all
        .next()
        .flatten()
        .unwrap_or_default()
        .iter()
        .map(|name| name.trim().to_lowercase())
        .collect();
    let column = |names: &[&str]| {
        names
            .iter()
            .find_map(|name| head.iter().position(|h| h == name))
    };
    let (Some(url), Some(username), Some(password)) =
        (column(&URL), column(&USERNAME), column(&PASSWORD))
    else {
        return Err("browser.logins_columns");
    };
    let email = column(&["email"]);
    if all.len() > ROWS_MAX {
        return Err("browser.logins_many");
    }
    let (mut rows, mut invalid) = (Vec::new(), 0);
    for record in all {
        let Some(record) = record else {
            invalid += 1;
            continue;
        };
        let cell = |at: usize| record.get(at).cloned().unwrap_or_default();
        let name = cell(username);
        let row = Row {
            url: first_address(&cell(url)),
            // Proton Pass leaves the username out of a login with only an email.
            username: if name.is_empty() {
                email.map(cell).unwrap_or_default()
            } else {
                name
            },
            password: cell(password),
        };
        let long = |text: &str| text.chars().count() > TEXT_MAX;
        if long(&row.username) || long(&row.password) {
            invalid += 1;
        } else {
            rows.push(row);
        }
    }
    Ok((rows, invalid))
}

/// The first web address in a cell: some managers put several in one, with commas between.
fn first_address(cell: &str) -> String {
    if origin_of(cell).is_some() || !cell.contains(',') {
        return cell.to_string();
    }
    let mut parts = cell.split(',').map(str::trim);
    parts
        .find(|p| origin_of(p).is_some())
        .unwrap_or(cell)
        .to_string()
}

/// `rows` as Chrome exports them.
pub fn write(rows: &[Row]) -> String {
    let quoted = |text: &str| format!("\"{}\"", text.replace('"', "\"\""));
    let mut text = String::from("name,url,username,password\r\n");
    for row in rows {
        let name = row.url.split("://").last().unwrap_or_default();
        text += &format!(
            "{name},{},{},{}\r\n",
            row.url,
            quoted(&row.username),
            quoted(&row.password)
        );
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The rows of `text` as tuples, and how many could not be read.
    fn rows(text: &str) -> (Vec<(String, String, String)>, u32) {
        let (rows, invalid) = read(text).unwrap();
        let all = rows.into_iter().map(|r| (r.url, r.username, r.password));
        (all.collect(), invalid)
    }

    /// A row as a tuple.
    fn row(url: &str, username: &str, password: &str) -> (String, String, String) {
        (url.into(), username.into(), password.into())
    }

    #[test]
    fn the_files_of_the_usual_password_managers_are_read() {
        // Chrome, with the mark some programs start a file with.
        let chrome = "\u{feff}name,url,username,password,note\r\na.com,https://a.com/x,lucia,\"p,\"\"w\",\r\n";
        assert_eq!(rows(chrome).0, [row("https://a.com/x", "lucia", "p,\"w")]);
        // Bitwarden, two addresses in one.
        let bitwarden = "folder,name,login_uri,login_username,login_password\n,A,\"https://a.com,https://b.com\",me,pw\n";
        assert_eq!(rows(bitwarden).0, [row("https://a.com", "me", "pw")]);
        // Firefox quotes everything; Safari capitalises.
        let firefox =
            "\"url\",\"username\",\"password\"\n\"https://a.com\",\"me\",\"two\nlines\"\n\n";
        assert_eq!(rows(firefox).0, [row("https://a.com", "me", "two\nlines")]);
        let safari = "Title,URL,Username,Password\nA,https://a.com,me,pw";
        assert_eq!(rows(safari).0, [row("https://a.com", "me", "pw")]);
        // Proton Pass leaves the username empty for a login with only an email.
        let proton = "name,url,email,username,password\nA,https://a.com,me@a.com,,pw\n";
        assert_eq!(rows(proton).0, [row("https://a.com", "me@a.com", "pw")]);
    }

    #[test]
    fn a_broken_file_is_refused_and_a_broken_row_only_counted() {
        let head = "url,username,password\n";
        for (text, why) in [
            ("a,b\n1,2\n".to_string(), "browser.logins_columns"),
            (String::new(), "browser.logins_columns"),
            (
                format!("{head}\"https://a.com,me,pw\n"),
                "browser.logins_file",
            ),
            (
                format!("{head}{}", "a,b,c\n".repeat(10_001)),
                "browser.logins_many",
            ),
        ] {
            assert_eq!(read(&text).err(), Some(why));
        }
        let text = format!("{head}\"https://a.com\"x,me,pw\nhttps://b.com,me,pw\nhttps://c.com\n");
        // A short row has no password, which the import refuses.
        let want = vec![
            row("https://b.com", "me", "pw"),
            row("https://c.com", "", ""),
        ];
        assert_eq!(rows(&text), (want, 1));
        let long = format!("{head}https://a.com,me,{}\n", "x".repeat(2000));
        assert_eq!(rows(&long), (vec![], 1));
    }

    #[test]
    fn what_is_written_reads_back_the_same() {
        let all = [Row {
            url: "https://a.com".into(),
            username: "lu,cia".into(),
            password: "a\"b\nc ".into(),
        }];
        let text = write(&all);
        assert!(text.starts_with("name,url,username,password\r\na.com,"));
        assert_eq!(
            rows(&text),
            (vec![row("https://a.com", "lu,cia", "a\"b\nc ")], 0)
        );
    }
}
