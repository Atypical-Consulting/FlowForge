//! Branch information for pre-filling the Create PR form.
//!
//! Provides a Tauri command that reads the current branch,
//! detects the default base branch, generates a suggested title,
//! and collects commit messages ahead of the base.

use super::error::GitHubError;
use super::types::BranchInfoForPr;
use crate::git::RepositoryState;
use crate::git::history::commit_text;
use tauri::State;

/// Get branch information for pre-filling the Create PR form.
///
/// Reads the current branch, detects the default base (main/master),
/// generates a title from the branch name, and collects commit
/// messages ahead of the base branch.
#[tauri::command]
pub async fn github_get_branch_info_for_pr(
    state: State<'_, RepositoryState>,
) -> Result<BranchInfoForPr, GitHubError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitHubError::Internal("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)
            .map_err(|e| GitHubError::Internal(format!("Failed to open repository: {}", e)))?;

        // Get current branch name
        let head = repo
            .head()
            .map_err(|e| GitHubError::Internal(format!("Failed to get HEAD: {}", e)))?;
        let current_branch = head
            .shorthand()
            .unwrap_or("HEAD")
            .to_string();

        let default_base = detect_default_base(&repo);

        // Generate suggested title from branch name
        let suggested_title = branch_name_to_title(&current_branch);

        // Collect commit messages ahead of base
        let commit_messages = collect_commits_ahead(&repo, &default_base).unwrap_or_default();

        Ok(BranchInfoForPr {
            current_branch,
            default_base,
            suggested_title,
            commit_messages,
        })
    })
    .await
    .map_err(|e| GitHubError::Internal(format!("Task join error: {}", e)))?
}

/// The remote's default branch: the one origin/HEAD points to, else whichever
/// of main and master exists.
fn detect_default_base(repo: &git2::Repository) -> String {
    let remote_head = repo.find_reference("refs/remotes/origin/HEAD").ok();
    if let Some(name) = remote_head
        .as_ref()
        .and_then(|r| r.symbolic_target().ok().flatten())
        .and_then(|target| target.strip_prefix("refs/remotes/origin/"))
    {
        return name.to_string();
    }
    let exists = |name: &str| {
        repo.find_reference(&format!("refs/remotes/origin/{name}"))
            .is_ok()
    };
    if !exists("main") && exists("master") {
        "master".to_string()
    } else {
        "main".to_string()
    }
}

/// Convert a branch name like "feature/add-dark-mode" to "Add dark mode".
fn branch_name_to_title(branch: &str) -> String {
    // Strip common prefixes
    let stripped = branch
        .strip_prefix("feature/")
        .or_else(|| branch.strip_prefix("fix/"))
        .or_else(|| branch.strip_prefix("hotfix/"))
        .or_else(|| branch.strip_prefix("bugfix/"))
        .or_else(|| branch.strip_prefix("release/"))
        .or_else(|| branch.strip_prefix("chore/"))
        .unwrap_or(branch);

    // Replace separators with spaces and capitalize first letter
    let title: String = stripped
        .replace(['-', '_'], " ");

    let mut chars = title.chars();
    match chars.next() {
        None => String::new(),
        Some(first) => {
            let upper: String = first.to_uppercase().collect();
            upper + chars.as_str()
        }
    }
}

/// Collect the summaries of the commits HEAD has and origin/{base} does not
/// (`git log origin/{base}..HEAD`).
fn collect_commits_ahead(
    repo: &git2::Repository,
    default_base: &str,
) -> Result<Vec<String>, git2::Error> {
    let head_oid = repo.head()?.target().ok_or_else(|| {
        git2::Error::from_str("HEAD is not a direct reference")
    })?;

    let base_ref_name = format!("refs/remotes/origin/{}", default_base);
    let base_ref = match repo.find_reference(&base_ref_name) {
        Ok(r) => r,
        Err(_) => return Ok(vec![]), // No remote base to compare against
    };
    let base_oid = base_ref.target().ok_or_else(|| {
        git2::Error::from_str("Base reference is not a direct reference")
    })?;

    if repo.merge_base(head_oid, base_oid).is_err() {
        return Ok(vec![]); // No common ancestor
    }

    let mut revwalk = repo.revwalk()?;
    revwalk.push(head_oid)?;
    // Not "until the merge base": after a merge of the base into the branch,
    // that commit does not separate the two.
    revwalk.hide(base_oid)?;
    revwalk.set_sorting(git2::Sort::TOPOLOGICAL)?;

    let mut messages = Vec::new();
    for oid_result in revwalk {
        let oid = oid_result?;
        if let Ok(commit) = repo.find_commit(oid)
            && let Some(summary) = commit.summary_bytes() {
                messages.push(commit_text(&commit, summary));
            }
    }

    Ok(messages)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::merge::merge_no_ff;
    use crate::gitflow::test_support::{
        checkout, commit_file, create_and_checkout, current_branch, init_repo,
    };

    #[test]
    fn default_base_follows_the_remote_head() {
        let (_dir, repo) = init_repo();
        let tip = repo.head().unwrap().target().unwrap();
        for name in ["main", "develop"] {
            repo.reference(&format!("refs/remotes/origin/{name}"), tip, true, "")
                .unwrap();
        }
        assert_eq!(detect_default_base(&repo), "main");
        repo.reference_symbolic(
            "refs/remotes/origin/HEAD",
            "refs/remotes/origin/develop",
            true,
            "",
        )
        .unwrap();
        assert_eq!(detect_default_base(&repo), "develop");
    }

    #[test]
    fn lists_commits_after_merging_the_base_into_the_branch() {
        let (_dir, repo) = init_repo();
        let base = current_branch(&repo);
        create_and_checkout(&repo, "feature/x");
        commit_file(&repo, "x1.txt", "1", "feat: x1");
        checkout(&repo, &base);
        let tip = commit_file(&repo, "m.txt", "m", "chore: main");
        repo.reference("refs/remotes/origin/main", tip, true, "").unwrap();
        merge_no_ff(&repo, &base, "feature/x", "Merge main").unwrap();
        commit_file(&repo, "x2.txt", "2", "feat: x2");

        assert_eq!(
            collect_commits_ahead(&repo, "main").unwrap(),
            ["feat: x2", "Merge main", "feat: x1"]
        );
    }
}
