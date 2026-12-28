//! Nexum core library: builds the Tauri application and registers the
//! commands the frontend can call. Feature modules (adapters, permissions,
//! PTY, ...) are added here as the phases progress.

pub mod accounts;
pub mod adapters;
pub mod app_log;
pub mod app_menu;
pub mod app_window;
pub mod attachments;
pub mod automations;
pub mod background;
#[cfg(test)]
mod bindings;
pub mod bots;
pub mod browser;
pub mod cleanup;
pub mod cli;
pub mod commands;
pub mod diagnostics;
pub mod drafts;
pub mod drops;
pub mod editors;
pub mod events;
mod file_commands;
pub mod files;
pub mod fonts;
pub mod formatter;
pub mod git;
pub mod github;
pub mod graph_commands;
pub mod hooks_commands;
pub mod issues;
pub mod keep_awake;
mod keys;
pub mod layouts;
pub mod links;
pub mod login;
pub mod market;
pub mod market_commands;
pub mod mcp_frame;
pub mod mcp_servers;
pub mod notebook;
pub mod policy;
pub mod ponytail;
pub mod ports;
pub mod process;
pub mod profile;
pub mod projects;
pub mod queue;
pub mod relay;
pub mod resources;
pub mod review_commands;
pub mod room;
mod scm_commands;
pub mod sealed;
pub mod sessions;
pub mod shell_history;
pub mod sounds;
pub mod speech;
pub mod ssh;
pub mod storage;
pub mod sync;
pub mod tasks;
pub mod teams;
pub mod telemetry;
pub mod terminal_themes;
pub mod theme_plugins;
pub mod tray;
pub mod usage;
pub mod windows;

/// Builds and runs the Tauri application. Called from `main.rs`, and as the
/// mobile entry point (unused today, kept because Tauri expects it).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Picks rustls' crypto provider once. reqwest brings aws-lc-rs and the updater
/// brings ring; with both enabled rustls cannot choose and panics on the first
/// TLS connection (relay, sync, sign-in).
pub fn install_tls_provider() {
    // An error only means a provider is already installed, which is fine.
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
}

pub fn run() {
    // Before anything else: Finder and desktop launchers give a bare PATH.
    adapters::discovery::adopt_login_shell_path();
    cli::offer();
    install_tls_provider();
    let quiet = std::env::args().any(|a| a == login::QUIET);
    let link = std::env::args().find(|a| links::is_link(a));
    // Not while developing, beside the installed app.
    if !cfg!(debug_assertions) && cli::client::open_already(quiet, link.as_deref()) {
        return;
    }
    tauri::Builder::default()
        // Only Rust calls it (`projects_pick_folder`); no JS permission is granted.
        .plugin(tauri_plugin_dialog::init())
        // Only Rust calls it (open a skill folder or OpenCode's config); no JS permission.
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // An MCP App's page, in its sealed frame.
        .register_uri_scheme_protocol(mcp_frame::SCHEME, |_, request| {
            mcp_frame::serve(request.uri().path())
        })
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("sealed-frames")
                .js_init_script_on_all_frames(mcp_frame::NO_WEBRTC)
                .build(),
        )
        // The interface starting over (a reload) forgets its browser tabs' pages: close them.
        .on_page_load(|view, load| {
            use tauri::{Manager, webview::PageLoadEvent};
            if view.label() == "main" && load.event() == PageLoadEvent::Started {
                let app = view.app_handle().clone();
                std::thread::spawn(move || browser::close_all(&app));
            }
        })
        // Dictation needs the microphone in Nexum's own window; a website in the Browser asks.
        .on_permission_request(|view, kind| speech::permission(view.label(), &kind))
        // Clicks on Nexum's own menu items go to the frontend (macOS menu bar).
        .on_menu_event(app_menu::on_event)
        .on_window_event(windows::on_event)
        .manage(windows::Starts::default())
        .manage(links::Waiting::default())
        .manage(adapters::pty::PtyService::default())
        .manage(background::Background::default())
        .manage(market::service::MarketState::default())
        .manage(attachments::Picked::default())
        .manage(relay::client::PhoneControl::default())
        .manage(speech::commands::SpeechState::default())
        .manage(notebook::commands::Kernels::default())
        .manage(browser::Views::default())
        .manage(browser::Downloads::default())
        .manage(browser::Jars::default())
        .manage(browser::import::PickedFile::default())
        .manage(browser::logins::Logins::default())
        .setup(move |app| {
            use tauri::{Emitter, Manager};
            let data_dir = app.path().app_data_dir()?;
            app_log::start(&data_dir);
            telemetry::start(&data_dir);
            commands::open_on_click(app.handle());
            // Drops from the last run: their terminals are gone with it.
            drops::clear(&drops::root());
            // A run with the app closed gives way first: the app goes on with its chats.
            automations::closed::take_over(&data_dir);
            app.manage(commands::AppState::open(data_dir));
            if let Ok(ready) = &app.state::<commands::AppState>().0 {
                let handle = app.handle().clone();
                let helper = move || handle.state::<background::Background>().helper();
                let _ = ready.sessions.background.set(Box::new(helper));
            }
            app.manage(issues::commands::Logins::default());
            app.manage(bots::commands::Bots::default());
            app.manage(ssh::commands::Hosts::default());
            app.manage(ssh::machines::Making::default());
            app.manage(commands::SignIns::default());
            if let Ok(r) = &app.state::<commands::AppState>().0 {
                let handle = app.handle().clone();
                r.sessions.tasks.set_listener(Box::new(move |list| {
                    let _ = handle.emit("tasks://changed", list);
                }));
                let handle = app.handle().clone();
                let _ = r.sessions.on_left_out.set(Box::new(move |paths| {
                    let _ = handle.emit("worktree://left-out", paths);
                }));
            }
            #[cfg(target_os = "linux")]
            speech::enable_microphone(app.handle());
            sync::commands::start(app.handle());
            relay::client::start_saved(app.handle());
            teams::commands::start_watcher(app.handle());
            automations::commands::start(app.handle());
            mcp_servers::commands::start(app.handle());
            usage::probe::start(app.handle());
            keep_awake::start(app.handle());
            cleanup::commands::start(app.handle());
            cli::server::start(app.handle());
            if let Some(url) = link {
                links::open(app.handle(), url);
            }
            if !quiet {
                windows::window_show(app.handle().clone(), windows::MAIN.into())
                    .map_err(|e| e.message)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_status,
            cli::commands::cli_status,
            cli::commands::cli_set,
            automations::commands::automations_list,
            automations::commands::automations_runs,
            automations::commands::automations_next,
            automations::commands::automations_save,
            automations::commands::automations_set_enabled,
            automations::commands::automations_remove,
            automations::commands::automations_run,
            bots::commands::bots_start,
            bots::commands::bots_list,
            bots::commands::bots_add,
            bots::commands::bots_save,
            bots::commands::bots_remove,
            bots::commands::bots_pause,
            bots::commands::bots_code,
            ssh::commands::ssh_hosts,
            ssh::commands::ssh_config_hosts,
            ssh::commands::ssh_wsl,
            ssh::commands::ssh_add,
            ssh::commands::ssh_rename,
            ssh::commands::ssh_remove,
            ssh::commands::ssh_connect,
            ssh::commands::ssh_reconnect,
            ssh::commands::ssh_ports,
            ssh::commands::ssh_forward,
            ssh::commands::ssh_unforward,
            ssh::machines::machines_list,
            ssh::machines::machine_create,
            ssh::machines::machine_stop,
            ssh::machines::machine_destroy,
            ssh::commands::ssh_disconnect,
            ssh::commands::ssh_install,
            ssh::commands::ssh_uninstall,
            ssh::commands::ssh_accounts,
            ssh::commands::ssh_known_accounts,
            ssh::commands::ssh_folder,
            ssh::commands::ssh_set_folder,
            issues::commands::issues_list,
            issues::commands::issues_page,
            issues::commands::issues_edit,
            issues::commands::issues_spaces,
            issues::commands::issues_create,
            issues::commands::issues_boards,
            issues::commands::issues_board,
            issues::commands::issues_board_move,
            issues::commands::integrations_status,
            issues::commands::integration_connect,
            issues::commands::integration_disconnect,
            app_window::app_set_badge,
            app_window::icon::app_set_icon,
            keep_awake::keep_awake_set,
            ports::scan::ports_scan,
            ports::stop::ports_stop,
            resources::resources_read,
            room::resources_room,
            policy::policy_get,
            app_menu::app_menu_set,
            tray::tray_set,
            tray::tray_hide,
            login::login_start,
            login::login_start_set,
            keys::keys_read,
            keys::keys_write,
            keys::keys_open,
            browser::browser_keys,
            cleanup::commands::cleanup_get,
            cleanup::commands::cleanup_save,
            cleanup::commands::cleanup_scan,
            cleanup::commands::cleanup_size,
            cleanup::commands::cleanup_remove,
            cleanup::commands::cleanup_losing,
            cleanup::commands::cleanup_run,
            cleanup::commands::branches_delete,
            hooks_commands::hooks_get,
            hooks_commands::hooks_save,
            hooks_commands::hooks_approve,
            hooks_commands::hooks_revoke,
            hooks_commands::hooks_share,
            hooks_commands::hooks_setup_plan,
            hooks_commands::hooks_archive_plan,
            hooks_commands::hooks_run_setup,
            scm_commands::scm_stage,
            scm_commands::scm_unstage,
            scm_commands::scm_discard,
            scm_commands::scm_commit,
            scm_commands::scm_push,
            scm_commands::scm_publish,
            scm_commands::scm_remote,
            scm_commands::scm_pr_info,
            scm_commands::scm_pr_page,
            scm_commands::scm_pr_act,
            scm_commands::scm_open_prs,
            scm_commands::scm_check_log,
            scm_commands::scm_check_rerun,
            scm_commands::scm_stack,
            scm_commands::scm_stack_parent,
            scm_commands::scm_stack_add,
            scm_commands::scm_stack_merge,
            scm_commands::scm_pr_base,
            scm_commands::scm_pr_create,
            scm_commands::scm_write_pr,
            app_window::ui_set_zoom,
            windows::window_open,
            windows::window_start,
            windows::window_show,
            links::link_take,
            telemetry::commands::telemetry_status,
            telemetry::commands::telemetry_set,
            telemetry::commands::telemetry_reset_id,
            telemetry::commands::telemetry_track,
            mcp_servers::commands::mcp_servers_list,
            mcp_servers::commands::mcp_servers_known,
            mcp_servers::commands::mcp_servers_save,
            mcp_servers::commands::mcp_servers_remove,
            market_commands::market_items,
            market_commands::market_details,
            market_commands::market_marketplaces,
            market_commands::market_run,
            market_commands::market_sync_get,
            market_commands::market_sync_set,
            market_commands::market_synced,
            market_commands::market_terminal,
            market_commands::market_open_folder,
            market_commands::market_open_opencode_config,
            market_commands::market_forget,
            market_commands::skill_preview,
            market_commands::skill_share,
            market_commands::skill_links,
            market_commands::skill_unshare,
            market_commands::skill_link_read,
            market_commands::skill_link_add,
            commands::pty_open_shell,
            commands::pty_write,
            commands::pty_resize,
            commands::pty_kill,
            commands::pty_hold,
            commands::pty_attach,
            commands::terminals_kept,
            commands::background_set,
            commands::background_work,
            commands::background_stop,
            commands::quit_completely,
            commands::tasks_list,
            commands::tasks_stop,
            commands::tasks_dismiss,
            commands::accounts_list,
            commands::accounts_add,
            commands::accounts_update,
            commands::shared_config_status,
            commands::shared_config_copy,
            commands::accounts_remove,
            commands::accounts_status,
            commands::accounts_models,
            commands::agents_list,
            commands::agents_update,
            diagnostics::diagnostics,
            diagnostics::crash_take,
            diagnostics::logs_open,
            diagnostics::update_check,
            commands::clients_check,
            commands::clients_install,
            commands::accounts_login,
            commands::accounts_sign_in,
            commands::accounts_sign_in_stop,
            commands::projects_list,
            commands::projects_add,
            commands::projects_clone,
            commands::projects_create,
            commands::projects_reorder,
            commands::projects_scratch,
            commands::projects_rename,
            commands::projects_repos,
            commands::projects_other_worktrees,
            commands::projects_remove,
            commands::editors_list,
            commands::editor_open,
            commands::queue_list,
            commands::queue_add,
            commands::queue_remove,
            sync::commands::queue_claim,
            commands::notify,
            sounds::sound_pick,
            sounds::sound_read,
            commands::sessions_list,
            commands::sessions_create,
            commands::sessions_create_worktree,
            commands::sessions_create_cancel,
            commands::sessions_messages,
            commands::sessions_send,
            commands::sessions_cut_off,
            commands::sessions_back,
            commands::sessions_cli_back,
            commands::sessions_mcp,
            commands::sessions_mcp_app,
            commands::mcp_app_open,
            commands::follow_ups_list,
            commands::follow_ups_add,
            commands::follow_ups_update,
            commands::follow_ups_remove,
            commands::follow_ups_reorder,
            commands::follow_ups_pause,
            commands::follow_ups_send,
            commands::messages_search,
            relay::commands::phone_status,
            relay::commands::phone_typing,
            speech::commands::speech_models,
            speech::commands::speech_download,
            speech::commands::speech_stop,
            speech::commands::speech_delete,
            speech::commands::speech_load,
            speech::commands::speech_transcribe,
            teams::commands::teams_list,
            teams::commands::team_create,
            teams::commands::coordinator_create,
            teams::commands::crew_workers,
            teams::commands::team_set_auto,
            teams::commands::team_send_handover,
            teams::commands::team_dismiss_handover,
            relay::commands::phone_add,
            relay::commands::phone_allow,
            relay::commands::phone_remove,
            commands::attachments_read,
            commands::attachments_pick,
            commands::attachments_in_place,
            commands::attachments_stage,
            commands::terminal_drop_stage,
            commands::sessions_answer_permission,
            commands::sessions_answer_question,
            commands::sessions_answer_plan,
            commands::text_save,
            commands::sessions_stop,
            commands::sessions_stop_idle,
            commands::sessions_set_options,
            commands::usage_latest,
            commands::usage_history,
            commands::usage_live,
            commands::usage_live_forget,
            commands::projects_pick_folder,
            commands::projects_set_path,
            commands::sessions_continue_here,
            commands::sessions_hand_off,
            commands::sessions_side_context,
            commands::sessions_write_title,
            commands::sessions_set_writer,
            commands::sessions_open_as_chat,
            commands::sessions_update,
            commands::sessions_delete,
            commands::sessions_fork,
            commands::rewind_check,
            commands::rewind_run,
            commands::rewind_undo,
            commands::sections_list,
            commands::sections_create,
            commands::sections_rename,
            commands::sections_delete,
            commands::sessions_open_cli,
            commands::sessions_switch_account,
            commands::sessions_switch_client,
            commands::sessions_clear,
            commands::sessions_goal,
            commands::import_scan,
            commands::import_chat,
            commands::sessions_move,
            commands::sessions_cli_limit,
            commands::sessions_close_cli,
            commands::commands_list,
            commands::commands_save,
            commands::commands_remove,
            commands::commands_run,
            commands::layouts_get,
            commands::layouts_save,
            commands::sessions_delete_worktree,
            commands::git_status,
            commands::git_branches,
            commands::link_title,
            commands::git_files,
            commands::git_counts,
            commands::git_worktree_counts,
            commands::git_init,
            commands::git_write_message,
            review_commands::review_diff,
            review_commands::review_apply,
            review_commands::review_file,
            review_commands::review_start,
            review_commands::review_edits,
            review_commands::review_refs,
            review_commands::review_last_reply,
            review_commands::review_files,
            review_commands::review_text,
            review_commands::review_picture,
            graph_commands::graph_log,
            graph_commands::graph_details,
            graph_commands::graph_act,
            commands::git_merge_worktree,
            commands::git_open_pr,
            commands::git_merge_end,
            commands::conflict_file,
            commands::conflict_resolve,
            commands::conflict_restart,
            commands::conflict_mark_resolved,
            commands::open_link,
            browser::browser_engines,
            fonts::system_fonts,
            terminal_themes::terminal_themes_find,
            terminal_themes::terminal_themes_read,
            theme_plugins::theme_plugin_read,
            theme_plugins::theme_file_read,
            browser::browser_open,
            browser::browser_bounds,
            browser::browser_hide,
            browser::browser_go,
            browser::browser_close,
            browser::browser_device,
            browser::downloads::browser_download,
            browser::browser_find,
            browser::profiles::browser_profiles,
            browser::profiles::browser_profile_add,
            browser::profiles::browser_profile_remove,
            browser::profiles::browser_profile_clear,
            browser::import::browser_import_sources,
            browser::import::browser_import_sites,
            browser::import::browser_import_file,
            browser::import::browser_import,
            browser::logins::browser_logins,
            browser::logins::browser_login_password,
            browser::logins::browser_login_save,
            browser::logins::browser_logins_remove,
            browser::logins::browser_login_fill,
            browser::logins::browser_login_offered,
            browser::logins::browser_login_answer,
            browser::logins::browser_logins_import,
            browser::logins::browser_logins_export,
            browser::logins::browser_login_settings,
            browser::logins::browser_logins_offer,
            browser::logins::browser_logins_sync,
            browser::design::browser_design,
            browser::design::browser_picture,
            browser::browser_zoom,
            browser::browser_sleep,
            commands::open_project_file,
            commands::ponytail_band,
            commands::chat_undo,
            commands::ponytail_board,
            file_commands::files_save,
            file_commands::files_list,
            file_commands::files_create,
            file_commands::files_rename,
            file_commands::files_duplicate,
            file_commands::files_trash,
            file_commands::files_import,
            file_commands::files_reveal,
            file_commands::files_blame,
            file_commands::files_format,
            file_commands::files_draft,
            file_commands::files_keep_draft,
            drafts::drafts_list,
            drafts::drafts_save,
            drafts::drafts_kept,
            drafts::drafts_keep,
            drafts::drafts_forget,
            commands::files_read,
            commands::files_read_image,
            commands::files_read_pdf,
            commands::files_read_data,
            notebook::commands::notebook_pythons,
            notebook::commands::notebook_pick_python,
            notebook::commands::notebook_install,
            notebook::commands::notebook_make_env,
            notebook::commands::notebook_start,
            notebook::commands::notebook_send,
            notebook::commands::notebook_stop,
            commands::search_project,
            sync::commands::sync_sign_in,
            sync::commands::sync_sign_out,
            sync::commands::sync_sign_in_cancel,
            sync::commands::sync_email_send,
            sync::commands::sync_email_sign_in,
            sync::commands::sync_status,
            sync::commands::sync_now,
            sync::commands::sync_setup,
            sync::commands::sync_setup_confirm,
            sync::commands::sync_join_request,
            sync::commands::sync_join_poll,
            sync::commands::sync_join_finish,
            sync::commands::sync_pending,
            sync::commands::sync_approve,
            sync::commands::sync_reject,
            sync::commands::sync_recover,
            sync::commands::sync_devices,
            sync::commands::sync_remove_device,
            sync::commands::sync_rename_device,
            sync::commands::sync_wipe,
            sync::commands::sync_delete_account,
            sync::commands::sync_start_again,
            sync::commands::sync_merge_candidates,
            sync::commands::sync_merge,
            profile::commands::profile_get,
            profile::commands::profile_set_photo,
            profile::commands::profile_clear_photo,
            profile::commands::profile_set_names,
        ])
        // Window focus is a reason to sync now.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Focused(true) = event {
                use tauri::Manager;
                if let Ok(ready) = &window.app_handle().state::<commands::AppState>().0
                    && let Some(sync) = &ready.sync
                {
                    sync.signal(sync::engine::Signal::Focus);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event
                && let Some(url) = urls.iter().find(|u| links::is_link(u.as_str()))
            {
                links::open(app, url.to_string());
            }
            // A click on the Dock's icon while the window is hidden.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = event
            {
                let _ = windows::window_show(app.clone(), windows::MAIN.into());
            }
            // Stop every CLI and shell before the process exits, so none is orphaned; those of
            // the background program go on, unless the user turned that off.
            if let tauri::RunEvent::Exit = event {
                use tauri::Manager;
                if let Ok(ready) = &app.state::<commands::AppState>().0 {
                    cli::server::stop(&ready.data_dir);
                }
                let pty = app.state::<adapters::pty::PtyService>();
                if !app.state::<background::Background>().on() {
                    // Those on hosts: here the background program ends its own.
                    for id in pty.open_now().1 {
                        let _ = pty.kill(&id);
                    }
                }
                pty.kill_all();
                keep_awake::release();
                browser::shutdown();
                if let Ok(ready) = &app.state::<commands::AppState>().0 {
                    tauri::async_runtime::block_on(async {
                        ready.sessions.shutdown_all().await;
                        ssh::place::flush().await;
                    });
                }
                // Last: the chats that go on there still had something to say to it.
                let background = app.state::<background::Background>();
                tauri::async_runtime::block_on(background.leave());
            }
        });
}
