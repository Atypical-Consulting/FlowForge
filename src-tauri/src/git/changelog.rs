//! Changelog generation from conventional commits.
//!
//! This module provides functionality to generate formatted changelogs
//! from git commit history following the conventional commits specification.

use crate::git::history::{commit_day, commit_text};
use git2::{Oid, Repository, Sort};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::HashMap;
use tera::{Context, Tera};
use thiserror::Error;

/// Options for changelog generation.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ChangelogOptions {
    /// Tag or commit to start from (exclusive).
    pub from_ref: Option<String>,
    /// Tag or commit to end at (inclusive, defaults to HEAD).
    pub to_ref: Option<String>,
    /// Include unreleased commits (default: true).
    pub include_unreleased: bool,
    /// Group commits by scope within each type (default: false).
    pub group_by_scope: bool,
    /// Version string for the changelog header.
    pub version: Option<String>,
    /// Date string for the changelog header.
    pub date: Option<String>,
}

impl Default for ChangelogOptions {
    fn default() -> Self {
        Self {
            from_ref: None,
            to_ref: None,
            include_unreleased: true,
            group_by_scope: false,
            version: None,
            date: None,
        }
    }
}

/// Output from changelog generation.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ChangelogOutput {
    /// Rendered markdown changelog.
    pub markdown: String,
    /// Total number of commits included.
    pub commit_count: u32,
    /// Commits grouped by type.
    pub groups: Vec<CommitGroup>,
}

/// A group of commits by type.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitGroup {
    /// Commit type (e.g., "feat", "fix").
    pub commit_type: String,
    /// Display title (e.g., "Features", "Bug Fixes").
    pub title: String,
    /// Emoji for the commit type (e.g., sparkles for feat).
    pub emoji: String,
    /// Commits in this group.
    pub commits: Vec<ChangelogCommit>,
}

/// A commit entry for the changelog.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ChangelogCommit {
    /// Short commit hash.
    pub hash: String,
    /// Commit scope (optional).
    pub scope: Option<String>,
    /// Commit description.
    pub description: String,
    /// Whether this is a breaking change.
    pub breaking: bool,
    /// Commit author name.
    pub author: String,
    /// Commit date in ISO format.
    pub date: String,
}

/// Errors that can occur during changelog generation.
#[derive(Debug, Error, Clone, Serialize, Deserialize, Type)]
#[serde(tag = "type", content = "message")]
#[allow(clippy::enum_variant_names)]
pub enum ChangelogError {
    #[error("Git error: {0}")]
    GitError(String),
    #[error("Parse error: {0}")]
    ParseError(String),
    #[error("Template error: {0}")]
    TemplateError(String),
}

impl From<git2::Error> for ChangelogError {
    fn from(err: git2::Error) -> Self {
        ChangelogError::GitError(err.message().to_string())
    }
}

impl From<tera::Error> for ChangelogError {
    fn from(err: tera::Error) -> Self {
        ChangelogError::TemplateError(err.to_string())
    }
}

/// Default changelog template. `-%}` drops the line break after a tag, which
/// would otherwise be one more blank line for each commit.
const DEFAULT_TEMPLATE: &str = r#"# Changelog
{% for group in groups %}
## {{ group.emoji }} {{ group.title }}

{% for commit in group.commits -%}
- {% if commit.scope %}**{{ commit.scope }}:** {% endif %}{{ commit.description }}{% if commit.breaking %} **BREAKING**{% endif %} ([{{ commit.hash }}])
{% endfor -%}
{% endfor -%}
"#;

/// Versioned changelog template with optional version header.
const VERSIONED_TEMPLATE: &str = r#"# Changelog

## {% if version %}{{ version }}{% else %}Unreleased{% endif %}{% if date %} ({{ date }}){% endif %}
{% for group in groups %}
### {{ group.emoji }} {{ group.title }}

{% for commit in group.commits -%}
- {% if commit.scope %}**{{ commit.scope }}:** {% endif %}{{ commit.description }}{% if commit.breaking %} **BREAKING**{% endif %}
{% endfor -%}
{% endfor -%}
"#;

/// Order of commit types in the changelog (first = most important).
const TYPE_ORDER: &[&str] = &[
    "feat", "fix", "perf", "refactor", "docs", "style", "test", "chore", "ci", "build",
];

/// Map commit types to display titles.
fn get_type_title(commit_type: &str) -> &'static str {
    match commit_type {
        "feat" => "Features",
        "fix" => "Bug Fixes",
        "perf" => "Performance Improvements",
        "refactor" => "Code Refactoring",
        "docs" => "Documentation",
        "style" => "Styles",
        "test" => "Tests",
        "chore" => "Chores",
        "ci" => "Continuous Integration",
        "build" => "Build System",
        "revert" => "Reverts",
        _ => "Other Changes",
    }
}

/// Get the emoji for a commit type.
fn get_type_emoji(commit_type: &str) -> &'static str {
    match commit_type {
        "feat" => "\u{2728}",
        "fix" => "\u{1F41B}",
        "perf" => "\u{26A1}",
        "refactor" => "\u{1F528}",
        "docs" => "\u{1F4DD}",
        "style" => "\u{1F3A8}",
        "test" => "\u{1F9EA}",
        "chore" => "\u{2699}\u{FE0F}",
        "ci" => "\u{1F680}",
        "build" => "\u{1F4E6}",
        "revert" => "\u{21A9}\u{FE0F}",
        _ => "\u{1F4CB}",
    }
}

/// Group a commit belongs to. Types are case-insensitive, and all the types
/// without a section of their own share "Other Changes".
fn changelog_type(commit_type: &str) -> String {
    let lower = commit_type.to_lowercase();
    if lower == "revert" || TYPE_ORDER.contains(&lower.as_str()) {
        lower
    } else {
        "other".to_string()
    }
}

/// Get the sort order for a commit type (lower = higher priority).
fn get_type_order(commit_type: &str) -> usize {
    TYPE_ORDER
        .iter()
        .position(|&t| t == commit_type)
        .unwrap_or(TYPE_ORDER.len() + usize::from(commit_type != "revert"))
}

/// Internal struct to hold parsed commit info with type.
struct ParsedCommitInfo {
    commit: ChangelogCommit,
    commit_type: String,
}

/// Resolve a reference (tag, branch, or commit) to an Oid.
fn resolve_ref(repo: &Repository, reference: &str) -> Result<Oid, ChangelogError> {
    // Try as tag first
    if let Ok(tag_ref) = repo.find_reference(&format!("refs/tags/{}", reference))
        && let Some(target) = tag_ref.target() {
            // Could be annotated tag, need to peel
            if let Ok(obj) = repo.find_object(target, None)
                && let Ok(commit) = obj.peel_to_commit() {
                    return Ok(commit.id());
                }
            return Ok(target);
        }

    // Try as branch
    if let Ok(branch_ref) = repo.find_reference(&format!("refs/heads/{}", reference))
        && let Some(target) = branch_ref.target() {
            return Ok(target);
        }

    // Commit OID (full or short) or any other revision syntax
    if let Ok(obj) = repo.revparse_single(reference)
        && let Ok(commit) = obj.peel_to_commit() {
            return Ok(commit.id());
        }

    Err(ChangelogError::GitError(format!(
        "Could not resolve reference: {}",
        reference
    )))
}

/// Get commits in a range, parsing conventional commit format.
fn get_commits_in_range(
    repo: &Repository,
    from: Option<&str>,
    to: Option<&str>,
) -> Result<Vec<ParsedCommitInfo>, ChangelogError> {
    let unborn = repo.head().is_err_and(|e| e.code() == git2::ErrorCode::UnbornBranch);
    if unborn && to.is_none_or(|to| to == "HEAD") {
        return Ok(Vec::new()); // no commits yet
    }
    let mut revwalk = repo.revwalk()?;

    // Set the starting point
    let to_oid = if let Some(to_ref) = to {
        resolve_ref(repo, to_ref)?
    } else {
        repo.head()?.peel_to_commit()?.id()
    };

    revwalk.push(to_oid)?;
    revwalk.set_sorting(Sort::TIME)?;

    // Resolve the 'from' reference if provided and exclude everything
    // reachable from it, matching `git log from..to` semantics. Using
    // revwalk.hide() correctly excludes all ancestors of `from` regardless
    // of commit timestamps or merge topology, which a single-OID break could
    // not do under Sort::TIME.
    let from_oid = from.map(|f| resolve_ref(repo, f)).transpose()?;
    if let Some(from_id) = from_oid {
        revwalk.hide(from_id)?;
    }

    let mut commits = Vec::new();

    for oid_result in revwalk {
        let oid = oid_result?;

        let commit = repo.find_commit(oid)?;
        let message = commit_text(&commit, commit.message_bytes());

        // The parser rejects a message without a blank line after its subject,
        // which git allows; the subject alone is what matters here.
        let subject = commit_text(&commit, commit.summary_bytes().unwrap_or_default());

        // Try to parse as conventional commit
        if let Ok(conv) = git_conventional::Commit::parse(&message)
            .or_else(|_| git_conventional::Commit::parse(&subject))
        {
            let author = commit.author();

            let parsed = ParsedCommitInfo {
                commit: ChangelogCommit {
                    hash: format!("{:.7}", oid),
                    scope: conv.scope().map(|s| s.to_string()),
                    description: conv.description().to_string(),
                    breaking: conv.breaking(),
                    author: commit_text(&commit, author.name_bytes()),
                    date: commit_day(author.when()),
                },
                commit_type: changelog_type(conv.type_().as_str()),
            };
            commits.push(parsed);
        }
        // Skip non-conventional commits
    }

    Ok(commits)
}

/// Find the previous tag before the given reference.
///
/// # Arguments
/// * `repo` - The git repository
/// * `current` - The current reference (tag, branch, or commit)
///
/// # Returns
/// The name of the previous tag, if found.
#[allow(dead_code)]
pub fn find_previous_tag(repo: &Repository, current: &str) -> Option<String> {
    let current_oid = resolve_ref(repo, current).ok()?;
    let current_commit = repo.find_commit(current_oid).ok()?;
    let current_time = current_commit.time().seconds();

    let tag_names = repo.tag_names(None).ok()?;
    let mut tags_with_time: Vec<(String, i64)> = Vec::new();

    for name in tag_names.iter().filter_map(Result::ok) {
        let ref_name = format!("refs/tags/{}", name);
        if let Ok(reference) = repo.find_reference(&ref_name)
            && let Some(target) = reference.target()
                && let Ok(obj) = repo.find_object(target, None)
                    && let Ok(commit) = obj.peel_to_commit() {
                        let time = commit.time().seconds();
                        if time < current_time {
                            tags_with_time.push((name.to_string(), time));
                        }
                    }
    }

    // Sort by time descending and get the most recent one before current
    tags_with_time.sort_by_key(|b| std::cmp::Reverse(b.1));
    tags_with_time.first().map(|(name, _)| name.clone())
}

/// Generate a changelog from commit history.
///
/// # Arguments
/// * `repo` - The git repository
/// * `options` - Changelog generation options
///
/// # Returns
/// A `ChangelogOutput` containing the rendered markdown and commit data.
pub fn generate_changelog(
    repo: &Repository,
    options: ChangelogOptions,
) -> Result<ChangelogOutput, ChangelogError> {
    // Get commits in range
    let parsed_commits =
        get_commits_in_range(repo, options.from_ref.as_deref(), options.to_ref.as_deref())?;

    let commit_count = parsed_commits.len() as u32;

    // Group by type
    let mut groups_map: HashMap<String, Vec<ChangelogCommit>> = HashMap::new();

    for parsed in parsed_commits {
        groups_map
            .entry(parsed.commit_type)
            .or_default()
            .push(parsed.commit);
    }

    // Convert to groups and sort
    let mut groups: Vec<CommitGroup> = groups_map
        .into_iter()
        .map(|(commit_type, commits)| CommitGroup {
            title: get_type_title(&commit_type).to_string(),
            emoji: get_type_emoji(&commit_type).to_string(),
            commit_type,
            commits,
        })
        .collect();

    groups.sort_by_key(|g| get_type_order(&g.commit_type));

    // Render template
    let mut tera = Tera::default();
    let template_name = "changelog";
    let template = if options.version.is_some() || options.date.is_some() {
        VERSIONED_TEMPLATE
    } else {
        DEFAULT_TEMPLATE
    };

    tera.add_raw_template(template_name, template)?;

    let mut context = Context::new();
    context.insert("groups", &groups);
    if let Some(version) = &options.version {
        context.insert("version", version);
    }
    if let Some(date) = &options.date {
        context.insert("date", date);
    }

    let markdown = tera.render(template_name, &context)?;

    Ok(ChangelogOutput {
        markdown,
        commit_count,
        groups,
    })
}

// ============================================================================
// IPC Commands
// ============================================================================

use crate::git::error::GitError;
use crate::git::repository::RepositoryState;
use tauri::State;

/// Generate a changelog from commit history.
///
/// Generates markdown changelog grouped by commit type.
#[tauri::command]
pub async fn generate_changelog_cmd(
    state: State<'_, RepositoryState>,
    from_ref: Option<String>,
    to_ref: Option<String>,
    version: Option<String>,
) -> Result<ChangelogOutput, GitError> {
    let path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&path)?;

        let options = ChangelogOptions {
            from_ref,
            to_ref,
            include_unreleased: true,
            group_by_scope: false,
            version,
            date: Some(chrono::Local::now().format("%Y-%m-%d").to_string()),
        };

        generate_changelog(&repo, options).map_err(|e| match e {
            ChangelogError::GitError(msg) => GitError::OperationFailed(msg),
            ChangelogError::ParseError(msg) => GitError::OperationFailed(msg),
            ChangelogError::TemplateError(msg) => GitError::Internal(msg),
        })
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_repository_without_commits_has_an_empty_changelog() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        // What the form asks for.
        let options = ChangelogOptions { to_ref: Some("HEAD".to_string()), ..Default::default() };
        assert_eq!(generate_changelog(&repo, options).unwrap().commit_count, 0);
    }

    #[test]
    fn test_type_order() {
        assert_eq!(get_type_order("feat"), 0);
        assert_eq!(get_type_order("fix"), 1);
        assert_eq!(get_type_order("chore"), 7);
        assert!(get_type_order("unknown") > get_type_order("build"));
    }

    #[test]
    fn test_type_titles() {
        assert_eq!(get_type_title("feat"), "Features");
        assert_eq!(get_type_title("fix"), "Bug Fixes");
        assert_eq!(get_type_title("perf"), "Performance Improvements");
        assert_eq!(get_type_title("unknown"), "Other Changes");
    }

    #[test]
    fn test_changelog_options_default() {
        let options = ChangelogOptions::default();
        assert!(options.from_ref.is_none());
        assert!(options.to_ref.is_none());
        assert!(options.include_unreleased);
        assert!(!options.group_by_scope);
    }

    #[test]
    fn test_group_sorting() {
        let commits = vec![ChangelogCommit {
            hash: "abc1234".to_string(),
            scope: Some("api".to_string()),
            description: "add endpoint".to_string(),
            breaking: false,
            author: "Dev".to_string(),
            date: "2024-01-01".to_string(),
        }];

        // Create groups manually to test sorting
        let mut groups = [
            CommitGroup {
                commit_type: "chore".to_string(),
                title: "Chores".to_string(),
                emoji: get_type_emoji("chore").to_string(),
                commits: commits.clone(),
            },
            CommitGroup {
                commit_type: "feat".to_string(),
                title: "Features".to_string(),
                emoji: get_type_emoji("feat").to_string(),
                commits: commits.clone(),
            },
            CommitGroup {
                commit_type: "fix".to_string(),
                title: "Bug Fixes".to_string(),
                emoji: get_type_emoji("fix").to_string(),
                commits,
            },
        ];

        groups.sort_by_key(|g| get_type_order(&g.commit_type));

        assert_eq!(groups[0].commit_type, "feat");
        assert_eq!(groups[1].commit_type, "fix");
        assert_eq!(groups[2].commit_type, "chore");
    }

    #[test]
    fn test_breaking_change_in_commit() {
        let commit = ChangelogCommit {
            hash: "abc1234".to_string(),
            scope: Some("api".to_string()),
            description: "change response format".to_string(),
            breaking: true,
            author: "Dev".to_string(),
            date: "2024-01-01".to_string(),
        };

        assert!(commit.breaking);
    }

    #[test]
    fn test_template_rendering() {
        let groups = vec![CommitGroup {
            commit_type: "feat".to_string(),
            title: "Features".to_string(),
            emoji: get_type_emoji("feat").to_string(),
            commits: vec![ChangelogCommit {
                hash: "abc1234".to_string(),
                scope: Some("api".to_string()),
                description: "add new endpoint".to_string(),
                breaking: false,
                author: "Dev".to_string(),
                date: "2024-01-01".to_string(),
            }],
        }];

        let mut tera = Tera::default();
        tera.add_raw_template("changelog", DEFAULT_TEMPLATE)
            .unwrap();

        let mut context = Context::new();
        context.insert("groups", &groups);

        let result = tera.render("changelog", &context).unwrap();
        assert!(result.contains("# Changelog"));
        assert!(result.contains("Features"));
        assert!(result.contains("\u{2728}")); // sparkles emoji
        assert!(result.contains("**api:**"));
        assert!(result.contains("add new endpoint"));
    }

    fn commit_to(
        repo: &Repository,
        msg: &str,
        parents: &[git2::Oid],
        update_ref: Option<&str>,
    ) -> git2::Oid {
        let mut index = repo.index().unwrap();
        let tree_id = index.write_tree().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let sig = git2::Signature::now("Test", "test@test.com").unwrap();
        let parent_commits: Vec<git2::Commit> =
            parents.iter().map(|p| repo.find_commit(*p).unwrap()).collect();
        let parent_refs: Vec<&git2::Commit> = parent_commits.iter().collect();
        repo.commit(update_ref, &sig, &sig, msg, &tree, &parent_refs)
            .unwrap()
    }

    #[test]
    fn test_range_excludes_reachable_from() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        {
            let mut cfg = repo.config().unwrap();
            cfg.set_str("user.name", "Test").unwrap();
            cfg.set_str("user.email", "test@test.com").unwrap();
        }

        // Linear history: c1 (from) -> c2 -> c3 (to), all conventional.
        let c1 = commit_to(&repo, "feat: one", &[], Some("HEAD"));
        let c2 = commit_to(&repo, "fix: two", &[c1], Some("HEAD"));
        let c3 = commit_to(&repo, "feat: three", &[c2], Some("HEAD"));

        let c1_str = c1.to_string();
        let c3_str = c3.to_string();

        // from=c1 (exclusive), to=c3: should include only c2 and c3.
        let commits =
            get_commits_in_range(&repo, Some(&c1_str), Some(&c3_str)).unwrap();
        assert_eq!(commits.len(), 2);
        let descs: Vec<&str> = commits.iter().map(|c| c.commit.description.as_str()).collect();
        assert!(descs.contains(&"three"));
        assert!(descs.contains(&"two"));
        assert!(!descs.contains(&"one"));
    }

    #[test]
    fn test_range_from_not_ancestor_does_not_leak() {
        // When `from` is NOT an ancestor of `to`, only commits unique to
        // `to`'s history (excluding `from`'s reachable set) should appear.
        let dir = tempfile::TempDir::new().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        {
            let mut cfg = repo.config().unwrap();
            cfg.set_str("user.name", "Test").unwrap();
            cfg.set_str("user.email", "test@test.com").unwrap();
        }

        // base -> a (on a diverged branch "from")
        //      \-> b -> c (on "to")
        let base = commit_to(&repo, "chore: base", &[], Some("HEAD"));
        let a = commit_to(&repo, "feat: branch-a", &[base], None);
        let b = commit_to(&repo, "fix: branch-b", &[base], None);
        let c = commit_to(&repo, "feat: branch-c", &[b], None);

        let a_str = a.to_string();
        let c_str = c.to_string();

        // from=a (diverged), to=c. `git log a..c` excludes a AND base
        // (base is reachable from a), yielding only b and c.
        let commits = get_commits_in_range(&repo, Some(&a_str), Some(&c_str)).unwrap();
        let descs: Vec<&str> = commits.iter().map(|c| c.commit.description.as_str()).collect();
        assert!(descs.contains(&"branch-c"));
        assert!(descs.contains(&"branch-b"));
        assert!(!descs.contains(&"branch-a"));
        assert!(!descs.contains(&"base"));
        assert_eq!(commits.len(), 2);
    }

    #[test]
    fn test_versioned_template_rendering() {
        let groups = vec![CommitGroup {
            commit_type: "fix".to_string(),
            title: "Bug Fixes".to_string(),
            emoji: get_type_emoji("fix").to_string(),
            commits: vec![ChangelogCommit {
                hash: "def5678".to_string(),
                scope: None,
                description: "fix critical bug".to_string(),
                breaking: true,
                author: "Dev".to_string(),
                date: "2024-01-15".to_string(),
            }],
        }];

        let mut tera = Tera::default();
        tera.add_raw_template("changelog", VERSIONED_TEMPLATE)
            .unwrap();

        let mut context = Context::new();
        context.insert("groups", &groups);
        context.insert("version", "v1.0.0");
        context.insert("date", "2024-01-15");

        let result = tera.render("changelog", &context).unwrap();
        assert!(result.contains("## v1.0.0 (2024-01-15)"));
        assert!(result.contains("Bug Fixes"));
        assert!(result.contains("\u{1F41B}")); // bug emoji
        assert!(result.contains("**BREAKING**"));
    }

    #[test]
    fn only_titles_and_lists_are_set_apart_by_a_blank_line() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        let mut parent = vec![];
        for message in ["fix: one", "feat(ui)!: two", "feat: three"] {
            parent = vec![commit_to(&repo, message, &parent, Some("HEAD"))];
        }
        let render = |version: Option<&str>| {
            let options = ChangelogOptions {
                version: version.map(str::to_string),
                ..Default::default()
            };
            let changelog = generate_changelog(&repo, options).unwrap().markdown;
            changelog.lines().map(|l| l.split(" ([").next().unwrap().to_string()).collect::<Vec<_>>().join("\n")
        };

        let mut features = ["- three", "- **ui:** two **BREAKING**"];
        if !render(None).contains(&features.join("\n")) {
            features.reverse(); // made in the same second
        }
        let features = features.join("\n");
        assert_eq!(
            render(None),
            format!("# Changelog\n\n## \u{2728} Features\n\n{features}\n\n## \u{1F41B} Bug Fixes\n\n- one")
        );
        assert_eq!(
            render(Some("1.0")),
            format!(
                "# Changelog\n\n## 1.0\n\n### \u{2728} Features\n\n{features}\n\n### \u{1F41B} Bug Fixes\n\n- one"
            )
        );
    }

    #[test]
    fn short_commit_hash_is_accepted_as_a_range_end() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        let c1 = commit_to(&repo, "feat: one", &[], Some("HEAD"));
        commit_to(&repo, "fix: two", &[c1], Some("HEAD"));

        let commits = get_commits_in_range(&repo, Some(&format!("{c1:.7}")), None).unwrap();

        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].commit.description, "two");
    }

    #[test]
    fn long_ranges_are_complete() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        let mut parents = Vec::new();
        for i in 0..510 {
            parents = vec![commit_to(&repo, &format!("fix: {i}"), &parents, Some("HEAD"))];
        }

        assert_eq!(get_commits_in_range(&repo, None, None).unwrap().len(), 510);
    }

    #[test]
    fn commit_without_blank_line_after_the_subject_is_included() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        commit_to(&repo, "feat: wrapped\nsubject", &[], Some("HEAD"));

        let commits = get_commits_in_range(&repo, None, None).unwrap();

        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].commit.description, "wrapped subject");
    }

    #[test]
    fn unknown_and_capitalised_types_get_one_section_each() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        for msg in ["feat: a", "Feat: b", "deps: c", "wip: d", "revert: e"] {
            let parent = repo.head().ok().and_then(|h| h.target());
            commit_to(&repo, msg, parent.as_slice(), Some("HEAD"));
        }

        let groups = generate_changelog(&repo, ChangelogOptions::default()).unwrap().groups;

        let titles: Vec<_> = groups.iter().map(|g| (g.title.as_str(), g.commits.len())).collect();
        assert_eq!(titles, [("Features", 2), ("Reverts", 1), ("Other Changes", 2)]);
    }
}
