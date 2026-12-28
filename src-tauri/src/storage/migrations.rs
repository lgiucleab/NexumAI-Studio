//! Database schema as numbered migrations. Migration N moves the database
//! from `PRAGMA user_version` N-1 to N. Never edit a released migration:
//! add a new one, so existing databases upgrade cleanly.

/// Every migration, in order. Index 0 is migration 1.
pub const MIGRATIONS: &[&str] = &[
    // 1: the DESIGN.md §7 data model. Ids are UUIDv7 text, times are Unix
    // milliseconds, enums are snake_case text.
    r#"
    CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        client TEXT NOT NULL,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        config_dir TEXT,            -- NULL = the CLI's own default login
        created_at INTEGER NOT NULL
    );
    CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL
    );
    CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        client TEXT NOT NULL,
        title TEXT NOT NULL,
        model TEXT,
        mode TEXT NOT NULL,
        worktree_path TEXT,
        branch TEXT,
        cli_session_id TEXT,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL
    );
    CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (session_id, seq)
    );
    CREATE TABLE permission_rules (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        client TEXT NOT NULL,
        tool TEXT NOT NULL,
        pattern TEXT NOT NULL,
        created_at INTEGER NOT NULL
    );
    CREATE TABLE usage_snapshots (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        ts INTEGER NOT NULL,
        status TEXT,
        five_hour_pct REAL,
        five_hour_resets_at INTEGER,
        seven_day_pct REAL,
        seven_day_resets_at INTEGER,
        cost_usd REAL
    );
    CREATE INDEX usage_by_account ON usage_snapshots (account_id, ts);
    CREATE TABLE layouts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        panes_json TEXT NOT NULL
    );
    CREATE TABLE queue_items (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        prompt TEXT NOT NULL,
        run_after INTEGER,
        status TEXT NOT NULL
    );
    "#,
    // 2: per-session reasoning effort and permission mode (NULL = the CLI's default).
    r#"
    ALTER TABLE sessions ADD COLUMN effort TEXT;
    ALTER TABLE sessions ADD COLUMN permission_mode TEXT;
    "#,
    // 3: saved commands per project, and one layout per project.
    r#"
    CREATE TABLE commands (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        command TEXT NOT NULL,
        created_at INTEGER NOT NULL
    );
    CREATE INDEX commands_by_project ON commands (project_id, created_at);
    CREATE UNIQUE INDEX layouts_by_project ON layouts (project_id);
    "#,
    // 4: OpenCode plugins installed through Nexum, per account. OpenCode has
    // no list command and Nexum never reads its config (it can hold keys).
    r#"
    CREATE TABLE market_installs (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        package TEXT NOT NULL,
        installed_at INTEGER NOT NULL,
        PRIMARY KEY (account_id, package)
    );
    "#,
    // 5: sync-ready schema. `projects` is rebuilt (SQLite can't drop NOT NULL
    // in place) so `path` is nullable: a project synced from another device has
    // no folder here until the user picks one. The runner turns foreign keys
    // off around this, or dropping the old table would cascade-delete every
    // session, command and layout (sqlite.org/lang_altertable.html#otheralter).
    r#"
    CREATE TABLE projects_new (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT UNIQUE,           -- NULL = no folder chosen on this device
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO projects_new (id, name, path, created_at)
        SELECT id, name, path, created_at FROM projects;
    DROP TABLE projects;
    ALTER TABLE projects_new RENAME TO projects;
    ALTER TABLE accounts ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE accounts ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;  -- deleted elsewhere, still used here
    ALTER TABLE sessions ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sessions ADD COLUMN origin_device TEXT;                 -- NULL = made on this device
    ALTER TABLE commands ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE layouts ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE sync_outbox (
        record_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        deleted INTEGER NOT NULL,
        queued_at INTEGER NOT NULL
    );
    CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    -- Device private keys and the sign-in refresh token; the whole file is
    -- already SQLCipher-encrypted with its key in the OS secret store.
    CREATE TABLE sync_secrets (name TEXT PRIMARY KEY, value BLOB NOT NULL);
    "#,
    // 6: queued prompts, synced. The phase-1 placeholder table was never
    // written to, so it is replaced: an item now belongs to a session.
    r#"
    DROP TABLE queue_items;
    CREATE TABLE queue_items (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        prompt TEXT NOT NULL,
        run_after INTEGER NOT NULL,
        window TEXT NOT NULL,           -- five_hour or seven_day: which reset it waits for
        origin_device TEXT,             -- NULL = queued on this device
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE INDEX queue_by_session ON queue_items (session_id);
    "#,
    // 7: cross-account. Both synced.
    r#"
    ALTER TABLE accounts ADD COLUMN icon TEXT;        -- NULL = the name's initial
    ALTER TABLE sessions ADD COLUMN handed_to TEXT;   -- the session this one was handed off to
    "#,
    // 8: agent teams. Device-only, not synced.
    r#"
    CREATE TABLE teams (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        auto INTEGER NOT NULL,
        max_rounds INTEGER NOT NULL,
        reviews INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
    );
    CREATE TABLE team_agents (
        team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        PRIMARY KEY (team_id, role)
    );
    CREATE TABLE team_handovers (
        id TEXT PRIMARY KEY,
        team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        from_role TEXT NOT NULL,
        to_role TEXT NOT NULL,
        text TEXT NOT NULL,
        with_diff INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (team_id, from_role)
    );
    "#,
    // 9: side chats. Synced. NULL = an ordinary chat; else the main chat it sits beside.
    r#"
    ALTER TABLE sessions ADD COLUMN parent_session_id TEXT;
    "#,
    // 10: the chat menu. pinned, archived_at, section_id and nest_parent_id
    // are synced; unread, keep_awake and fork_from are this device's only.
    // section_id and nest_parent_id have no foreign key: a synced chat may
    // arrive before its section or its parent chat.
    r#"
    ALTER TABLE sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sessions ADD COLUMN unread INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sessions ADD COLUMN archived_at INTEGER;      -- NULL = not archived
    ALTER TABLE sessions ADD COLUMN section_id TEXT;          -- NULL = no section
    ALTER TABLE sessions ADD COLUMN nest_parent_id TEXT;      -- NULL = not nested (not a side chat's parent)
    ALTER TABLE sessions ADD COLUMN keep_awake INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sessions ADD COLUMN fork_from TEXT;           -- a fork's source CLI conversation, until it starts
    CREATE TABLE sidebar_sections (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        position INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX sections_by_project ON sidebar_sections (project_id, position);
    "#,
    // 11: plugin sync (`market::synced`). Synced. One row per (client, item);
    // the id is derived from both, so every computer uses the same one.
    r#"
    CREATE TABLE synced_plugins (
        id TEXT PRIMARY KEY,
        client TEXT NOT NULL,
        item_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0
    );
    "#,
    // 12: device names (`sync::names`). Synced. The id is the device's id.
    r#"
    CREATE TABLE device_names (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0
    );
    "#,
    // 13: project order in the sidebar. Synced. Every existing project starts at 0, so they keep
    // their oldest-first order (ties fall back to created_at); a new project goes last.
    r#"
    ALTER TABLE projects ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
    "#,
    // 14: the Activity inbox (Phase 3 item 1). Synced: events at or before this time are
    // cleared from the inbox and the Agents list. `unread` starts syncing too (no schema change).
    r#"
    ALTER TABLE sessions ADD COLUMN activity_cleared_at INTEGER;
    "#,
    // 15: worktree hooks (Phase 4 §6.1.1). Local only: a project's setup/archive settings,
    // local scripts and approvals stay on this device. Goes with its project.
    r#"
    CREATE TABLE project_hooks (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        settings TEXT NOT NULL
    );
    "#,
    // 16: "Branch from" (Phase 4 §6.1.4): what a worktree chat's branch started from. Local only,
    // like the worktree's folder.
    r#"
    ALTER TABLE sessions ADD COLUMN base TEXT;
    "#,
    // 17: the linked issue or pull request (Phase 4 §6.1.5), a web address. Local only.
    r#"
    ALTER TABLE sessions ADD COLUMN link TEXT;
    "#,
    // 18: worktree cleanup (Phase 4 §6.1.7): the rules (one row of JSON) and what they removed.
    // Local only, like the worktrees.
    r#"
    CREATE TABLE cleanup_rules (id INTEGER PRIMARY KEY CHECK (id = 1), rules TEXT NOT NULL);
    CREATE TABLE cleanup_log (
        id INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        rule TEXT NOT NULL,
        removed INTEGER NOT NULL,
        bytes INTEGER NOT NULL
    );
    "#,
    // 19: task folders (Phase 4 §6.1.8): the repositories a chat's folder has a worktree of, and
    // what each started from. Local only, like the folder.
    r#"
    CREATE TABLE task_repos (
        folder TEXT NOT NULL,
        name TEXT NOT NULL,
        base TEXT,
        PRIMARY KEY (folder, name)
    );
    "#,
    // 20: worktrees made by other tools (Phase 4 §6.1.9) that chats work in: never Nexum's to
    // delete. Local only, like the folders.
    r#"
    CREATE TABLE outside_worktrees (path TEXT PRIMARY KEY);
    "#,
    // 21: follow-ups (Phase 4 §6.2.2): messages waiting for a chat's turn to end. Local only.
    r#"
    CREATE TABLE follow_ups (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        pos INTEGER NOT NULL,
        text TEXT NOT NULL,
        attachments TEXT NOT NULL,      -- JSON, as on the sent message
        paused INTEGER NOT NULL,
        created_at INTEGER NOT NULL
    );
    CREATE INDEX follow_ups_by_session ON follow_ups (session_id, pos);
    "#,
    // 22: "Rewind to here" (Phase 4 §6.2.3). All local.
    r#"
    -- Before each sent message: the files (JSON: folder -> git tree), and the CLI's
    -- conversation and place in it, when known.
    CREATE TABLE rewind_points (
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        trees TEXT,
        cli_session_id TEXT,
        cli_point TEXT,
        PRIMARY KEY (session_id, seq)
    );
    ALTER TABLE sessions ADD COLUMN cli_point TEXT;   -- where the CLI's conversation stands after its last turn
    ALTER TABLE sessions ADD COLUMN fork_at TEXT;     -- with fork_from: where the copy ends
    ALTER TABLE sessions ADD COLUMN recap TEXT;       -- '1': the next conversation starts with the chat's history as text
    ALTER TABLE sessions ADD COLUMN last_seq INTEGER; -- the highest seq a rewind removed: never used twice, sync tells rows by it
    "#,
    // 23: quick commands (Phase 4 §6.3.4): saved commands get a name, may be agent prompts, and may
    // belong to every project (`project_id` NULL, so the table is rebuilt).
    r#"
    CREATE TABLE commands_new (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,  -- NULL = every project
        label TEXT NOT NULL DEFAULT '',                  -- '' = named after its command
        command TEXT NOT NULL,
        agent TEXT,                                      -- the CLI a prompt goes to; NULL = a command line
        append_enter INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO commands_new (id, project_id, command, created_at, updated_at)
        SELECT id, project_id, command, created_at, updated_at FROM commands;
    DROP TABLE commands;
    ALTER TABLE commands_new RENAME TO commands;
    CREATE INDEX commands_by_project ON commands (project_id, created_at);
    -- Commands another device sent that the version before this one could not read: tried again.
    UPDATE OR IGNORE sync_state SET key = 'orphan:' || substr(key, 9)
        WHERE key LIKE 'unknown:%' AND json_valid(value)
          AND json_extract(value, '$.body.kind') = 'command';
    "#,
    // 24: finding the changes agents made to a file (Phase 4 §6.4.8) without reading every message.
    "CREATE INDEX messages_diffs ON messages (session_id) WHERE kind = 'diff';",
    // 25: text typed in the editor that isn't in its file yet (Phase 4 §6.5.1). Local only.
    r#"
    CREATE TABLE file_drafts (
        session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,   -- one of the two is set
        project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        text TEXT NOT NULL,
        base TEXT NOT NULL              -- what the file held when the typing began
    );
    CREATE UNIQUE INDEX file_drafts_by_file
        ON file_drafts (COALESCE(session_id, project_id), path);
    "#,
    // 26: the Browser's profiles and the cookies each keeps (Phase 4 §6.6.6). Local only.
    r#"
    CREATE TABLE browser_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,             -- empty for the first one, which the interface names
        imported TEXT,                  -- JSON: what was last imported into it
        created_at INTEGER NOT NULL
    );
    INSERT INTO browser_profiles (id, name, created_at) VALUES ('default', '', 0);
    CREATE TABLE browser_cookies (
        profile_id TEXT NOT NULL REFERENCES browser_profiles(id) ON DELETE CASCADE,
        domain TEXT NOT NULL,           -- a leading dot: its subdomains get it too
        path TEXT NOT NULL,
        name TEXT NOT NULL,
        value TEXT NOT NULL,
        expires INTEGER NOT NULL,       -- seconds since 1970
        secure INTEGER NOT NULL,
        http_only INTEGER NOT NULL,
        same_site TEXT,
        PRIMARY KEY (profile_id, domain, path, name)
    ) WITHOUT ROWID;
    "#,
    // 27: saved logins (Phase 4 §6.6.8), synced only when the user turns that on, and the sites
    // whose logins are never offered for saving. Local only.
    r#"
    CREATE TABLE browser_logins (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL REFERENCES browser_profiles(id) ON DELETE CASCADE,
        origin TEXT NOT NULL,           -- scheme, host and port: the only place it fills
        username TEXT NOT NULL,
        password TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX browser_logins_by_site
        ON browser_logins (profile_id, origin, username);
    CREATE TABLE browser_never (origin TEXT PRIMARY KEY) WITHOUT ROWID;   -- empty: every site
    "#,
    // 28: automations and their runs (Phase 4 §6.7.1). Local only: each runs on its computer.
    r#"
    CREATE TABLE automations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        prompt TEXT NOT NULL,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
        permission_mode TEXT,
        worktree INTEGER NOT NULL,      -- a new one for each run, or the project's folder
        precheck TEXT,                  -- the command that decides whether a run goes on
        schedule TEXT NOT NULL,         -- cron or RRULE
        enabled INTEGER NOT NULL,
        while_closed INTEGER NOT NULL,  -- also run with the app closed
        grace_minutes INTEGER NOT NULL, -- how late a run may still start
        next_run_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
    );
    CREATE TABLE automation_runs (
        id TEXT PRIMARY KEY,
        automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
        due_at INTEGER NOT NULL,
        ended_at INTEGER,
        manual INTEGER NOT NULL,
        status TEXT NOT NULL,
        reason TEXT,                    -- why it failed or was skipped: a code
        output TEXT,                    -- what the check or the setup script printed
        session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL
    );
    CREATE INDEX automation_runs_by_automation ON automation_runs (automation_id, due_at);
    CREATE INDEX automation_runs_by_session ON automation_runs (session_id);
    "#,
    // 29: MCP servers and where each is on (Phase 4 §6.7.3). Local only, as the CLIs' settings are.
    r#"
    CREATE TABLE mcp_servers (
        name TEXT PRIMARY KEY,
        target TEXT NOT NULL,           -- an address, or a command line
        keys TEXT NOT NULL,             -- names of environment variables, by spaces; never values
        created_at INTEGER NOT NULL
    );
    CREATE TABLE mcp_places (
        server TEXT NOT NULL REFERENCES mcp_servers(name) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        project_id TEXT REFERENCES projects(id) ON DELETE CASCADE   -- NULL: every project
    );
    CREATE UNIQUE INDEX mcp_places_once
        ON mcp_places (server, account_id, ifnull(project_id, ''));
    "#,
    // 30: coordinators and their workers (Phase 4 §6.7.4). Local only, as teams are.
    r#"
    CREATE TABLE crew (
        session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
        coordinator_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,  -- NULL: it coordinates
        reports INTEGER NOT NULL DEFAULT 0,                             -- sent by itself so far
        reported INTEGER NOT NULL DEFAULT -1                            -- seq of the last end told
    );
    CREATE INDEX crew_by_coordinator ON crew (coordinator_id);
    "#,
    // 31: Telegram bots (Phase 4 §6.7.8). Local only; the token is in the system's secret store.
    r#"
    CREATE TABLE bots (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
        permission_mode TEXT,
        telegram_id INTEGER NOT NULL UNIQUE,
        username TEXT NOT NULL,
        owner_id INTEGER,                   -- NULL: nobody sent the code yet
        owner TEXT,                         -- the owner's name in Telegram
        session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,  -- the chat that goes on
        told INTEGER NOT NULL DEFAULT -1,   -- seq of the chat's last message sent to Telegram
        seen INTEGER NOT NULL DEFAULT 0     -- the last Telegram update read
    );
    "#,
    // 32: SSH hosts (Phase 4 §6.8.2). Local only: another computer has its own SSH config and keys.
    r#"
    CREATE TABLE ssh_hosts (
        id TEXT PRIMARY KEY,
        host TEXT NOT NULL UNIQUE,          -- a name from the SSH config, or user@address
        name TEXT NOT NULL,
        in_use INTEGER NOT NULL DEFAULT 0,  -- connected when the app closed
        created_at INTEGER NOT NULL
    );
    "#,
    // 33: where each project is on each host (Phase 4 §6.8.4).
    r#"
    CREATE TABLE project_places (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        host_id TEXT NOT NULL REFERENCES ssh_hosts(id) ON DELETE CASCADE,
        folder TEXT NOT NULL,               -- as the host knows it
        PRIMARY KEY (project_id, host_id)
    );
    "#,
    // 34: the ports of hosts that are open on this computer (Phase 4 §6.8.7).
    r#"
    CREATE TABLE ssh_forwards (
        host_id TEXT NOT NULL REFERENCES ssh_hosts(id) ON DELETE CASCADE,
        there INTEGER NOT NULL,
        here INTEGER,                       -- the port the user chose; NULL: the same, or one near
        PRIMARY KEY (host_id, there)
    );
    "#,
    // 35: the hosts that a project's scripts made, and what ends them (Phase 4 §6.8.9).
    r#"
    CREATE TABLE ssh_machines (
        host_id TEXT PRIMARY KEY REFERENCES ssh_hosts(id) ON DELETE CASCADE,
        name TEXT NOT NULL,                 -- as the repo file calls it
        folder TEXT NOT NULL,               -- where its scripts run on this computer
        destroy TEXT NOT NULL               -- as the user approved it
    );
    "#,
    // 36: the limits that count a day or a month (Phase 4 §6.9.3).
    r#"
    ALTER TABLE usage_snapshots ADD COLUMN long_kind TEXT;
    ALTER TABLE usage_snapshots ADD COLUMN long_pct REAL;
    ALTER TABLE usage_snapshots ADD COLUMN long_resets_at INTEGER;
    "#,
    // 37: what the next run of the app needs to go on with a chat's agent (Phase 5 row 1).
    r#"
    ALTER TABLE sessions ADD COLUMN kept TEXT; -- JSON; NULL: no agent of it goes on without the app
    "#,
    // 38: a bot can be switched off without forgetting it or its token.
    r#"
    ALTER TABLE bots ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
    "#,
    // 39: what workers told a coordinator that has not heard it yet. Local only, as crews are.
    r#"
    CREATE TABLE crew_reports (
        id INTEGER PRIMARY KEY,         -- in the order they came
        coordinator_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        text TEXT NOT NULL
    );
    "#,
    // 40: what is typed in a message box and not sent yet. Local only.
    r#"
    CREATE TABLE drafts (
        session_id TEXT UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,   -- one of the two is set
        project_id TEXT UNIQUE REFERENCES projects(id) ON DELETE CASCADE,   -- its new chat's
        text TEXT NOT NULL,
        files TEXT NOT NULL             -- JSON: the paths attached
    );
    "#,
    // 41: a chat put away until a time (Unix ms); NULL = not snoozed. Synced with it.
    "ALTER TABLE sessions ADD COLUMN snoozed_until INTEGER;",
    // 42: messages the user put aside to send another day. Local only.
    r#"
    CREATE TABLE kept_drafts (
        id INTEGER PRIMARY KEY,         -- in the order they were saved
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        files TEXT NOT NULL,            -- JSON: the paths attached
        saved_at INTEGER NOT NULL       -- Unix ms
    );
    "#,
    // 43: one row, with its own key, for each paired phone. The one key all phones shared
    // until now becomes a row of its own. Local only.
    r#"
    CREATE TABLE phones (
        id INTEGER PRIMARY KEY,         -- in the order they were added
        key TEXT NOT NULL,              -- base64url pairing key; of a 'gone' phone, its channel
        state TEXT NOT NULL,            -- 'open', 'waiting', 'allowed', 'shared' or 'gone'
        phone TEXT NOT NULL DEFAULT '', -- the id the phone made up for itself
        name TEXT NOT NULL DEFAULT '',
        newest INTEGER NOT NULL DEFAULT 0, -- time of the newest frame opened (Unix ms)
        push TEXT                       -- JSON: where its alerts go; NULL = none
    );
    INSERT INTO phones (key, state)
        SELECT CAST(value AS TEXT), 'shared' FROM sync_secrets WHERE name = 'relay_key';
    DELETE FROM sync_secrets WHERE name IN ('relay_key', 'relay_replay_newest', 'relay_forget');
    "#,
    // 44: what phones asked this computer to do, for a day, so nothing is done twice. Local only.
    r#"
    CREATE TABLE phone_asks (
        rid TEXT PRIMARY KEY,           -- the id the phone gave it
        at INTEGER NOT NULL,            -- Unix ms
        answer TEXT                     -- JSON; NULL = still being done
    );
    "#,
    // 45: an index of what was said in chats, for search. It has row ids of its own: those of
    // `messages` can change when the file is compacted. A migration that makes `messages` anew
    // has to make the two triggers again. Local only.
    r#"
    CREATE TABLE message_rows (
        n INTEGER PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE
    );
    CREATE VIRTUAL TABLE message_text USING fts5(
        text, content='', contentless_delete=1, tokenize='trigram'
    );
    INSERT INTO message_rows (message_id)
        SELECT id FROM messages WHERE kind IN ('user_message', 'text_delta');
    INSERT INTO message_text (rowid, text)
        SELECT r.n, json_extract(m.payload_json, '$.text')
        FROM message_rows r JOIN messages m ON m.id = r.message_id;
    CREATE TRIGGER message_said AFTER INSERT ON messages
    WHEN new.kind IN ('user_message', 'text_delta') BEGIN
        INSERT INTO message_rows (message_id) VALUES (new.id);
        INSERT INTO message_text (rowid, text)
            SELECT n, json_extract(new.payload_json, '$.text') FROM message_rows WHERE message_id = new.id;
    END;
    CREATE TRIGGER message_gone AFTER DELETE ON messages BEGIN
        DELETE FROM message_text WHERE rowid = (SELECT n FROM message_rows WHERE message_id = old.id);
        DELETE FROM message_rows WHERE message_id = old.id;
    END;
    "#,
    // 46: 1 = the one that holds this computer's chats without a project. Never synced.
    "ALTER TABLE projects ADD COLUMN scratch INTEGER NOT NULL DEFAULT 0;",
];

/// The schema version a fully migrated database has.
pub const LATEST: i64 = MIGRATIONS.len() as i64;
