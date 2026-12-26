//! Tests for the port scanner's parsers and its project attribution.

use super::stop::*;
use super::*;
use std::path::PathBuf;

/// A raw listener with the given fields.
fn raw(host: &str, port: u16, pid: Option<u32>, cwd: Option<&str>, cmd: Option<&str>) -> Raw {
    Raw {
        host: host.into(),
        port,
        pid,
        name: Some("node".into()),
        cwd: cwd.map(PathBuf::from),
        command: cmd.map(Into::into),
    }
}

/// A project root.
fn root(label: &str, path: &str) -> Root {
    Root {
        project_id: uuid::Uuid::nil(),
        label: label.into(),
        path: normalize(&PathBuf::from(path)),
    }
}

#[test]
fn lsof_field_output_gives_each_listener_its_pid_and_name() {
    let out = "p501\ncnode\nf23\nn*:5173\nf24\nn[::1]:5173 (LISTEN)\np77\ncpostgres\nf5\nn127.0.0.1:5432\n";
    let rows = parse_lsof_listen(out);
    let got: Vec<_> = rows
        .iter()
        .map(|r| (r.host.as_str(), r.port, r.pid, r.name.as_deref()))
        .collect();
    assert_eq!(
        got,
        vec![
            ("*", 5173, Some(501), Some("node")),
            ("::1", 5173, Some(501), Some("node")),
            ("127.0.0.1", 5432, Some(77), Some("postgres")),
        ]
    );
}

#[test]
fn lsof_cwd_and_ps_output_map_pids_to_folders_and_commands() {
    let cwd = parse_lsof_cwd("p501\nfcwd\nn/Users/me/web\np77\nfcwd\nn/\n");
    assert_eq!(cwd[&501], PathBuf::from("/Users/me/web"));
    let ps = parse_ps("  501 node /Users/me/web/node_modules/.bin/vite\n   77 postgres -D /x\n");
    assert_eq!(ps[&501], "node /Users/me/web/node_modules/.bin/vite");
    assert_eq!(ps[&77], "postgres -D /x");
}

#[test]
fn proc_net_tcp_keeps_listeners_and_decodes_v4_and_v6() {
    let v4 = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
   0: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 4242 1\n\
   1: 0100007F:0016 0200007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 99 1\n";
    assert_eq!(
        parse_proc_net(v4),
        vec![("127.0.0.1".to_string(), 5173, 4242)]
    );
    let v6 = "  sl  local_address remote_address st\n\
   0: 00000000000000000000000000000000:0BB8 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000 0 7 1\n\
   1: 00000000000000000000000001000000:1F90 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000 0 8 1\n";
    assert_eq!(
        parse_proc_net(v6),
        vec![("::".to_string(), 3000, 7), ("::1".to_string(), 8080, 8)]
    );
}

#[test]
fn windows_netstat_finds_listeners_by_their_empty_foreign_address() {
    let out = "\r\nActive Connections\r\n\r\n  Proto  Local Address          Foreign Address        State           PID\r\n\
  TCP    0.0.0.0:5173           0.0.0.0:0              ABHÖREN         4410\r\n\
  TCP    [::]:5173              [::]:0                 LISTENING       4410\r\n\
  TCP    127.0.0.1:5173         127.0.0.1:50000        ESTABLISHED     4410\r\n";
    let rows = parse_netstat_ano(out);
    assert_eq!(rows.len(), 1, "the v6 twin of a v4 listener is dropped");
    assert_eq!(
        (rows[0].host.as_str(), rows[0].port, rows[0].pid),
        ("0.0.0.0", 5173, Some(4410))
    );
}

#[test]
fn a_port_belongs_to_the_deepest_project_folder_its_process_runs_in() {
    let roots = [
        root("web", "/repo/web"),
        root("web · dark-mode", "/repo/web/.wt/dark"),
    ];
    let ports = attribute(
        vec![
            raw("*", 3000, Some(1), Some("/repo/web/.wt/dark/app"), None),
            raw("*", 5173, Some(2), Some("/repo/web"), None),
            raw("*", 5432, Some(3), Some("/"), Some("postgres -D /var/db")),
            raw("*", 4000, Some(4), Some("/repo/webby"), None),
        ],
        &roots,
    );
    let owners: Vec<_> = ports
        .iter()
        .map(|p| (p.port, p.owner.as_ref().map(|o| o.label.as_str())))
        .collect();
    assert_eq!(
        owners,
        vec![
            (3000, Some("web · dark-mode")),
            (5173, Some("web")),
            (4000, None),
            (5432, None),
        ],
        "projects first, then by port; /repo/webby is not inside /repo/web"
    );
}

#[test]
fn without_a_matching_folder_the_command_line_decides() {
    let roots = [root("api", "/repo/api")];
    let ports = attribute(
        vec![raw(
            "*",
            8787,
            Some(9),
            None,
            Some("node /repo/api/node_modules/.bin/wrangler dev"),
        )],
        &roots,
    );
    assert_eq!(ports[0].owner.as_ref().unwrap().label, "api");
    let none = attribute(
        vec![raw("*", 1, Some(9), None, Some("x /repo/apiary"))],
        &roots,
    );
    assert!(none[0].owner.is_none());
}

#[test]
fn wildcard_v4_and_v6_of_one_process_are_one_row_with_a_localhost_url() {
    let ports = attribute(
        vec![
            raw("*", 5173, Some(1), None, None),
            raw("::", 5173, Some(1), None, None),
            raw("::1", 443, Some(2), None, None),
        ],
        &[],
    );
    let urls: Vec<_> = ports.iter().map(|p| p.url.as_str()).collect();
    assert_eq!(urls, vec!["https://[::1]:443", "http://localhost:5173"]);
}

#[test]
fn windows_cim_lines_give_names_and_command_lines() {
    let m = parse_cim("4410\tnode.exe\tnode C:\\repo\\web\\vite.js\r\n12\tsvchost.exe\t\r\n");
    assert_eq!(
        m[&4410],
        ("node.exe".into(), "node C:\\repo\\web\\vite.js".into())
    );
    assert_eq!(m[&12].1, "");
}

#[test]
fn only_the_same_process_of_a_project_may_be_stopped() {
    let ports = attribute(
        vec![
            raw("*", 3000, Some(7), Some("/repo/web"), None),
            raw("*", 5432, Some(8), Some("/"), None),
            raw("*", 4000, Some(std::process::id()), Some("/repo/web"), None),
        ],
        &[root("web", "/repo/web")],
    );
    assert!(may_stop(&ports, 3000, 7));
    assert!(!may_stop(&ports, 3000, 9), "another process took the port");
    assert!(!may_stop(&ports, 3001, 7), "another port");
    assert!(!may_stop(&ports, 5432, 8), "outside the projects");
    assert!(!may_stop(&ports, 4000, std::process::id()), "this app");
}

#[test]
fn a_tree_is_a_process_with_everything_it_started() {
    let table = parse_tree("  10   1 Ss\n  11  10 S\n  12  11 S+\n  13   1 S\n  14  10 Z\n");
    assert_eq!(tree_of(&table, 10), vec![10, 11, 12]);
    assert_eq!(tree_of(&table, 99), Vec::<u32>::new());
}

#[cfg(unix)]
#[tokio::test]
async fn a_server_that_ignores_the_request_is_ended_with_its_children() {
    let mut child = tokio::process::Command::new("/bin/sh")
        .args(["-c", "trap '' TERM; sleep 60 & while :; do sleep 1; done"])
        .spawn()
        .unwrap();
    let pid = child.id().unwrap();
    // The shell needs a moment to start the first `sleep`.
    let mut tree = Vec::new();
    while tree.len() < 2 {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        tree = tree_of(&processes().await, pid);
    }
    stop_tree(pid).await;
    child.wait().await.unwrap();
    let left = processes().await;
    assert!(tree.iter().all(|p| tree_of(&left, *p).is_empty()));
}
