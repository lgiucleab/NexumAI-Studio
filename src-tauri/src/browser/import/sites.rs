//! Which site a cookie belongs to, for picking what to import.

use super::ImportSite;
use std::collections::HashMap;

/// Second-level names registries sell under, as in `bbc.co.uk`.
const SECOND: [&str; 14] = [
    "ac", "co", "com", "edu", "go", "gob", "gouv", "gov", "ne", "net", "nom", "or", "org", "sch",
];

/// The site of a cookie's `domain`: `github.com` for `.api.github.com`. None for what no web
/// site can have.
// shortcut: a rule of thumb, so all of github.io is one site; the public suffix list if that matters.
pub fn of(domain: &str) -> Option<String> {
    let host = domain
        .strip_prefix('.')
        .unwrap_or(domain)
        .to_ascii_lowercase();
    if host.starts_with('[') {
        let ip = host.strip_prefix('[')?.strip_suffix(']')?;
        return ip.parse::<std::net::Ipv6Addr>().ok().map(|_| host.clone());
    }
    let labels: Vec<&str> = host.split('.').collect();
    let good = |l: &&str| {
        !l.is_empty()
            && l.len() <= 63
            && l.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    };
    // `.invalid` is Nexum's own mark (`profiles/jar.rs`).
    if host.len() > 253 || !labels.iter().all(good) || labels.last() == Some(&"invalid") {
        return None;
    }
    if host.parse::<std::net::Ipv4Addr>().is_ok() || labels.len() < 3 {
        return Some(host);
    }
    let n = labels.len();
    let under = labels[n - 1].len() == 2 && SECOND.contains(&labels[n - 2]);
    Some(labels[n - if under { 3 } else { 2 }..].join("."))
}

/// How many of `hosts` each site has, the most first.
pub fn count(hosts: &[String]) -> Vec<ImportSite> {
    let mut found: HashMap<String, u32> = HashMap::new();
    for site in hosts.iter().filter_map(|h| of(h)) {
        *found.entry(site).or_default() += 1;
    }
    let mut list: Vec<ImportSite> = found
        .into_iter()
        .map(|(site, cookies)| ImportSite { site, cookies })
        .collect();
    list.sort_by(|a, b| b.cookies.cmp(&a.cookies).then_with(|| a.site.cmp(&b.site)));
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cookie_belongs_to_its_registered_site() {
        for (domain, site) in [
            (".github.com", "github.com"),
            ("api.GitHub.com", "github.com"),
            ("www.bbc.co.uk", "bbc.co.uk"),
            (".t.co", "t.co"),
            ("localhost", "localhost"),
            ("192.168.1.4", "192.168.1.4"),
            ("[::1]", "[::1]"),
        ] {
            assert_eq!(of(domain).as_deref(), Some(site), "{domain}");
        }
        for bad in [
            "",
            ".",
            "a..com",
            "a b.com",
            "nexum.invalid",
            "a.com/x",
            "[x]",
            "é.com",
        ] {
            assert_eq!(of(bad), None, "{bad}");
        }
    }

    #[test]
    fn sites_are_listed_by_how_many_cookies_they_have() {
        let hosts = [".b.com", "a.com", "x.b.com", ".c.com", ".."].map(String::from);
        let list: Vec<_> = count(&hosts)
            .into_iter()
            .map(|s| (s.site, s.cookies))
            .collect();
        let want = [("b.com", 2), ("a.com", 1), ("c.com", 1)].map(|(s, n)| (s.to_string(), n));
        assert_eq!(list, want);
    }
}
