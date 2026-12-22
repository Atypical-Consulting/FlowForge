mod extensions;
mod git;
mod github;
mod gitflow;
mod window;

#[cfg(feature = "e2e")]
pub mod e2e;

use std::sync::Mutex;

use git::{
    RepositoryState, WatcherState,
    branch::{
        batch_delete_branches, checkout_branch, checkout_remote_branch, create_branch,
        delete_branch, get_branches_ahead_behind, get_recent_checkouts, list_all_branches,
        list_branches,
    },
    browse::{list_repo_files, read_repo_file},
    changelog::generate_changelog_cmd,
    clone::{cancel_clone, clone_repository},
    commands::{
        close_repository, get_repo_health_quick, get_repository_status, is_git_repository,
        open_in_terminal, open_repository,
    },
    config::{get_git_global_config, set_git_global_config},
    commit::{create_commit, get_last_commit_message},
    conventional::{
        get_scope_suggestions, infer_scope_from_staged, suggest_commit_type,
        validate_conventional_commit,
    },
    diff::{get_commit_file_base64, get_commit_file_diff, get_file_base64, get_file_diff, get_file_diff_hunks},
    gitignore::{
        detect_project_type, get_gitignore_template, list_gitignore_templates, write_init_files,
    },
    insights::{get_repo_insights, get_branch_health},
    nuget::fetch_nuget_info,
    init::git_init,
    graph::{get_commit_graph, search_commits},
    history::get_commit_details,
    merge::{abort_merge, get_merge_status, merge_branch},
    conflict::{get_conflict_content, list_conflict_files, resolve_conflict_file, resolve_conflict_with_side},
    askpass::answer_question,
    remote::{cancel_sync, fetch_from_remote, get_remotes, pull_from_remote, push_to_remote},
    staging::{
        get_staging_status, stage_all, stage_file, stage_files, stage_hunks, stage_lines,
        unstage_all, unstage_file, unstage_files, unstage_hunks, unstage_lines,
    },
    stash::{list_stashes, stash_apply, stash_drop, stash_pop, stash_save},
    tag::{create_tag, delete_tag, list_tags},
    undo::{get_undo_info, undo_last_operation},
    worktree::{create_worktree, delete_worktree, list_worktrees},
};
use extensions::discovery::discover_extensions;
use extensions::install::{
    extension_cancel_install, extension_fetch_manifest, extension_install, extension_uninstall,
};
use github::{
    github_check_rate_limit, github_create_pull_request, github_detect_remotes,
    github_get_auth_status, github_get_branch_info_for_pr, github_get_issue,
    github_get_pull_request, github_list_issues, github_list_pull_requests,
    github_merge_pull_request, github_poll_auth, github_sign_out, github_start_device_flow,
};
use gitflow::{
    abort_gitflow, finish_feature, finish_hotfix, finish_release, get_gitflow_status, init_gitflow,
    start_feature, start_hotfix, start_release,
};
use specta_typescript::Typescript;
use tauri::Manager;
use tauri_plugin_window_state::StateFlags;
use tauri_specta::{Builder, ErrorHandlingMode, collect_commands};
use window::{get_default_window_decorations, set_window_decorations};

fn command_builder<R: tauri::Runtime>() -> Builder<R> {
    git::error::refuse_untested_formats();
    Builder::<R>::new()
        // The whole frontend consumes `{ status: "ok" | "error" }` results and
        // a single shape per type (no `_Serialize`/`_Deserialize` split).
        .error_handling(ErrorHandlingMode::Result)
        .disable_serde_phases()
        .commands(collect_commands![
        // Repository commands
        open_repository::<R>,
        get_repository_status,
        is_git_repository,
        close_repository,
        // Staging commands
        get_staging_status,
        stage_file,
        unstage_file,
        stage_files,
        unstage_files,
        stage_all,
        unstage_all,
        // Diff commands
        get_file_diff,
        get_commit_file_diff,
        get_file_base64,
        get_commit_file_base64,
        get_file_diff_hunks,
        // Hunk/line staging commands
        stage_hunks,
        unstage_hunks,
        stage_lines,
        unstage_lines,
        // Commit commands
        create_commit,
        get_last_commit_message,
        // History commands
        get_commit_details,
        search_commits,
        // Graph commands
        get_commit_graph,
        // Remote commands
        get_remotes,
        fetch_from_remote,
        push_to_remote,
        pull_from_remote,
        cancel_sync,
        answer_question,
        // Branch commands
        list_branches,
        create_branch,
        checkout_branch,
        delete_branch,
        list_all_branches,
        checkout_remote_branch,
        batch_delete_branches,
        get_recent_checkouts,
        get_branches_ahead_behind,
        // Stash commands
        list_stashes,
        stash_save,
        stash_apply,
        stash_pop,
        stash_drop,
        // Tag commands
        list_tags,
        create_tag,
        delete_tag,
        // Merge commands
        merge_branch,
        get_merge_status,
        abort_merge,
        // Conflict commands
        list_conflict_files,
        get_conflict_content,
        resolve_conflict_file,
        resolve_conflict_with_side,
        // Gitflow commands
        init_gitflow,
        start_feature,
        finish_feature,
        start_release,
        finish_release,
        start_hotfix,
        finish_hotfix,
        get_gitflow_status,
        abort_gitflow,
        // Conventional commit commands
        validate_conventional_commit,
        suggest_commit_type,
        get_scope_suggestions,
        infer_scope_from_staged,
        generate_changelog_cmd,
        // Worktree commands
        list_worktrees,
        create_worktree,
        delete_worktree,
        // Undo commands
        get_undo_info,
        undo_last_operation,
        // Clone commands
        clone_repository,
        cancel_clone,
        // Init commands
        git_init,
        // Gitignore commands
        list_gitignore_templates,
        get_gitignore_template,
        detect_project_type,
        write_init_files,
        // NuGet proxy commands
        fetch_nuget_info,
        // Browse commands
        list_repo_files,
        read_repo_file,
        // Insights commands
        get_repo_insights,
        get_branch_health,
        // Config commands
        get_git_global_config,
        set_git_global_config,
        // Extension commands
        discover_extensions,
        extension_fetch_manifest,
        extension_install,
        extension_uninstall,
        extension_cancel_install,
        // GitHub commands
        github_start_device_flow,
        github_poll_auth,
        github_get_auth_status,
        github_sign_out,
        github_detect_remotes,
        github_check_rate_limit,
        // GitHub read commands
        github_list_pull_requests,
        github_get_pull_request,
        github_list_issues,
        github_get_issue,
        // GitHub write commands
        github_merge_pull_request,
        github_create_pull_request,
        github_get_branch_info_for_pr,
        // Welcome screen commands
        get_repo_health_quick,
        open_in_terminal,
        // Window commands
        set_window_decorations::<R>,
        get_default_window_decorations,
    ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Some(code) = git::askpass::answer_as_helper() {
        std::process::exit(code);
    }
    let builder = command_builder::<tauri::Wry>();

    #[cfg(debug_assertions)]
    {
        // specta-typescript refuses 64-bit integers (BigInt precision) and
        // emits `f64` as `number | null`; exported structs opt individual
        // fields back to plain `number` with `#[specta(type = Number)]`.
        builder
            .export(Typescript::default(), "../src/bindings.ts")
            .expect("Failed to export TypeScript bindings");
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        // Decorations are decided at startup (tiling compositor detection) and by
        // the `window.decorations` preference; the plugin must not persist and
        // replay a stale value on top of that decision.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::all() - StateFlags::DECORATIONS)
                .build(),
        )
        .manage(RepositoryState::new())
        .manage(Mutex::new(WatcherState::new()))
        .invoke_handler(builder.invoke_handler())
        .setup(move |app| {
            builder.mount_events(app)?;
            git::download::ask_in(app.handle().clone());

            // Show window after setup to prevent flash
            if let Some(window) = app.get_webview_window("main") {
                window::apply_startup_decorations(&window);
                window.show().ok();
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `src/bindings.ts` is generated at app startup, so nothing else notices
    /// when a command or type changes without the file being regenerated.
    #[test]
    fn committed_bindings_are_up_to_date() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("bindings.ts");
        command_builder::<tauri::Wry>()
            .export(Typescript::default(), &out)
            .unwrap();
        let committed = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/bindings.ts");
        let generated = std::fs::read_to_string(&out).unwrap();

        if std::env::var_os("UPDATE_BINDINGS").is_some() {
            std::fs::write(committed, generated).unwrap();
            return;
        }
        assert!(
            generated == std::fs::read_to_string(committed).unwrap(),
            "src/bindings.ts is stale; run `UPDATE_BINDINGS=1 cargo test committed_bindings`"
        );
    }
}
