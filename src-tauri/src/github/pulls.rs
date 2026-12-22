//! GitHub Pull Request read operations.
//!
//! Provides Tauri commands for listing and fetching pull requests
//! from the GitHub REST API. Uses the shared client helpers for
//! authenticated requests and pagination.

use super::client;
use super::error::GitHubError;
use super::remote::parse_github_url;
use super::types::{
    CommentInfo, CreatePullRequestResult, GitHubComment, GitHubCreatePrBody, GitHubMergePrBody,
    GitHubMergeResponse, GitHubPullRequest, LabelInfo, MergePullRequestResult, PullRequestDetail,
    PullRequestListResponse, PullRequestSummary,
};

use crate::git::RepositoryState;
use tauri::State;

/// List pull requests for a repository with pagination.
///
/// Returns a paginated list of pull request summaries sorted by
/// most recently updated. The `state` parameter can be "open",
/// "closed", or "all".
#[tauri::command]
pub async fn github_list_pull_requests(
    owner: String,
    repo: String,
    state: String,
    page: u32,
    per_page: u32,
) -> Result<PullRequestListResponse, GitHubError> {
    let path = format!("/repos/{}/{}/pulls", owner, repo);
    let page_str = page.to_string();
    let per_page_str = per_page.to_string();
    let params = [
        ("state", state.as_str()),
        ("page", &page_str),
        ("per_page", &per_page_str),
        ("sort", "updated"),
        ("direction", "desc"),
    ];

    let resp = client::github_get_with_params(&path, &params).await?;

    // Extract Link header before consuming the response body
    let link_header = resp
        .headers()
        .get("link")
        .and_then(|v| v.to_str().ok())
        .map(String::from);

    let prs: Vec<GitHubPullRequest> = resp
        .json()
        .await
        .map_err(|e| GitHubError::ApiError(format!("Failed to parse PR list: {}", e)))?;

    let items: Vec<PullRequestSummary> = prs
        .into_iter()
        .map(|pr| PullRequestSummary {
            number: pr.number,
            title: pr.title,
            state: pr.state,
            draft: pr.draft.unwrap_or(false),
            merged: pr.merged_at.is_some(),
            author_login: pr.user.login,
            author_avatar_url: pr.user.avatar_url,
            head_ref: pr.head.ref_name,
            base_ref: pr.base.ref_name,
            labels: pr
                .labels
                .into_iter()
                .map(|l| LabelInfo {
                    name: l.name,
                    color: l.color,
                    description: l.description,
                })
                .collect(),
            created_at: pr.created_at,
            updated_at: pr.updated_at,
            html_url: pr.html_url,
            comment_count: pr.comments.unwrap_or(0),
        })
        .collect();

    let (has_next_page, next_page) = match &link_header {
        Some(header) => {
            let next = client::parse_next_page(header);
            (next.is_some(), next)
        }
        None => (false, None),
    };

    Ok(PullRequestListResponse {
        items,
        has_next_page,
        next_page,
    })
}

/// Fetch full details for a single pull request including comments.
///
/// Makes two API calls: one for the PR detail and one for
/// the issue comments (which includes general discussion comments).
#[tauri::command]
pub async fn github_get_pull_request(
    owner: String,
    repo: String,
    number: u32,
) -> Result<PullRequestDetail, GitHubError> {
    // Fetch PR detail
    let pr_path = format!("/repos/{}/{}/pulls/{}", owner, repo, number);
    let pr_resp = client::github_get(&pr_path).await?;
    let pr: GitHubPullRequest = pr_resp
        .json()
        .await
        .map_err(|e| GitHubError::ApiError(format!("Failed to parse PR detail: {}", e)))?;

    // Fetch comments via issues endpoint (general discussion comments)
    let comments_path = format!("/repos/{}/{}/issues/{}/comments", owner, repo, number);
    let raw_comments: Vec<GitHubComment> = client::github_get_all(&comments_path).await?;

    let comments: Vec<CommentInfo> = raw_comments
        .into_iter()
        .map(|c| CommentInfo {
            id: c.id.to_string(),
            author_login: c.user.login,
            author_avatar_url: c.user.avatar_url,
            body: c.body,
            created_at: c.created_at,
            updated_at: c.updated_at,
            html_url: c.html_url,
        })
        .collect();

    Ok(PullRequestDetail {
        number: pr.number,
        title: pr.title,
        state: pr.state,
        draft: pr.draft.unwrap_or(false),
        merged: pr.merged_at.is_some(),
        author_login: pr.user.login,
        author_avatar_url: pr.user.avatar_url,
        head_ref: pr.head.ref_name,
        head_sha: pr.head.sha,
        base_ref: pr.base.ref_name,
        labels: pr
            .labels
            .into_iter()
            .map(|l| LabelInfo {
                name: l.name,
                color: l.color,
                description: l.description,
            })
            .collect(),
        body: pr.body.unwrap_or_default(),
        created_at: pr.created_at,
        updated_at: pr.updated_at,
        html_url: pr.html_url,
        comment_count: pr.comments.unwrap_or(0),
        review_comment_count: pr.review_comments.unwrap_or(0),
        commits: pr.commits.unwrap_or(0),
        additions: pr.additions.unwrap_or(0),
        deletions: pr.deletions.unwrap_or(0),
        changed_files: pr.changed_files.unwrap_or(0),
        comments,
    })
}

/// Merge a pull request with a specified merge strategy.
///
/// Calls the GitHub REST API PUT endpoint for merging.
/// Supports merge commit, squash, and rebase strategies.
#[tauri::command]
pub async fn github_merge_pull_request(
    owner: String,
    repo: String,
    pull_number: u32,
    merge_method: String,
    commit_title: Option<String>,
    commit_message: Option<String>,
    sha: Option<String>,
) -> Result<MergePullRequestResult, GitHubError> {
    let path = format!("/repos/{}/{}/pulls/{}/merge", owner, repo, pull_number);

    let body = GitHubMergePrBody {
        commit_title,
        commit_message,
        sha,
        merge_method: Some(merge_method),
    };

    let resp = client::github_put(&path, &body).await?;

    let merge_resp: GitHubMergeResponse = resp
        .json()
        .await
        .map_err(|e| GitHubError::ApiError(format!("Failed to parse merge response: {}", e)))?;

    Ok(MergePullRequestResult {
        merged: merge_resp.merged,
        sha: merge_resp.sha,
        message: merge_resp.message,
    })
}

/// How the GitHub API names the local `branch`: by the branch it was pushed to,
/// preceded by the owner when that is a fork.
fn head_on_github(
    repo: &git2::Repository,
    base_owner: &str,
    branch: &str,
) -> Result<String, GitHubError> {
    if repo.head_detached().unwrap_or(false) {
        return Err(GitHubError::ValidationFailed(
            "no branch is checked out. Create one from this commit and push it first".to_string(),
        ));
    }
    let refname = format!("refs/heads/{branch}");
    let text = |name: git2::Buf| std::str::from_utf8(&name).ok().map(str::to_string);
    let remote = repo.branch_upstream_remote(&refname).ok().and_then(text);
    let upstream = repo.branch_upstream_name(&refname).ok().and_then(text);
    let (Some(remote), Some(upstream)) = (remote, upstream) else {
        // Not known to be pushed; GitHub tells if it was not.
        return Ok(branch.to_string());
    };
    let pushed_as = upstream
        .strip_prefix(&format!("refs/remotes/{remote}/"))
        .unwrap_or(branch);
    let owner = repo
        .find_remote(&remote)
        .ok()
        .and_then(|r| parse_github_url(r.url().ok()?))
        .map(|(owner, _)| owner);
    Ok(match owner {
        Some(owner) if !owner.eq_ignore_ascii_case(base_owner) => format!("{owner}:{pushed_as}"),
        _ => pushed_as.to_string(),
    })
}

/// Create a new pull request.
///
/// Creates a PR from the specified head branch to the base branch.
/// Optionally creates it as a draft.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn github_create_pull_request(
    owner: String,
    repo: String,
    title: String,
    head: String,
    base: String,
    body: Option<String>,
    draft: Option<bool>,
    state: State<'_, RepositoryState>,
) -> Result<CreatePullRequestResult, GitHubError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitHubError::Internal("No repository open".to_string()))?;
    let base_owner = owner.clone();
    let head = tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)
            .map_err(|e| GitHubError::Internal(format!("Failed to open repository: {}", e)))?;
        head_on_github(&repo, &base_owner, &head)
    })
    .await
    .map_err(|e| GitHubError::Internal(format!("Task join error: {}", e)))??;

    let path = format!("/repos/{}/{}/pulls", owner, repo);

    let req_body = GitHubCreatePrBody {
        title,
        head,
        base,
        body,
        draft,
    };

    let resp = client::github_post(&path, &req_body).await?;

    let pr: GitHubPullRequest = resp
        .json()
        .await
        .map_err(|e| GitHubError::ApiError(format!("Failed to parse create PR response: {}", e)))?;

    Ok(CreatePullRequestResult {
        number: pr.number,
        html_url: pr.html_url,
        title: pr.title,
        state: pr.state,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::init_repo;

    #[test]
    fn a_branch_pushed_to_a_fork_is_named_with_its_owner() {
        let (_dir, repo) = init_repo();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        repo.remote("origin", "https://github.com/Upstream/app.git").unwrap();
        repo.remote("fork", "git@github.com:me/app.git").unwrap();
        for name in ["origin/shared", "fork/topic", "fork/other-name"] {
            repo.reference(&format!("refs/remotes/{name}"), head.id(), false, "").unwrap();
        }
        for (branch, upstream, expected) in [
            ("shared", Some("origin/shared"), "shared"),
            ("topic", Some("fork/topic"), "me:topic"),
            ("renamed", Some("fork/other-name"), "me:other-name"),
            ("local", None, "local"),
        ] {
            let mut local = repo.branch(branch, &head, false).unwrap();
            if upstream.is_some() {
                local.set_upstream(upstream).unwrap();
            }
            assert_eq!(head_on_github(&repo, "upstream", branch).unwrap(), expected);
        }

        repo.set_head_detached(head.id()).unwrap();
        head_on_github(&repo, "upstream", "abc1234").unwrap_err();
    }
}
