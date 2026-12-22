import { readFileSync } from "node:fs";
import { type App, expect, type Repo, test } from "./fixtures";

/*
 * For every backend command the UI calls: when it fails, the user is told why
 * and can carry on. The last test fails for a command this table leaves out.
 */

const why = (cmd: string) => `disk on fire (${cmd})`;

interface Row {
  /** Before the repository is opened. */
  setup?: (repo: Repo, app: App) => void;
  /** Everything the user does, with the command already failing. */
  act?: (app: App, repo: Repo) => Promise<void>;
  /** Act on the welcome page instead, without a repository. */
  welcome?: boolean;
  /** The error itself, for a command that does not send a GitError. */
  err?: unknown;
  /** What tells the user, when not the reason itself. */
  sees?: string | RegExp;
  /** Not announced, on purpose: why that is fine. */
  quiet?: string;
}

const github = (repo: Repo, app: App) => {
  repo.git("remote", "add", "origin", "https://github.com/o/r.git");
  app.stubs.set("github_get_auth_status", () => ({
    ok: {
      authenticated: true,
      username: "octocat",
      avatarUrl: null,
      scopes: ["repo"],
    },
  }));
  app.stubs.set("github_check_rate_limit", () => ({
    ok: { limit: 5000, remaining: 4999, reset: 0, used: 1 },
  }));
  const item = {
    number: 1,
    title: "First",
    state: "open",
    draft: false,
    merged: false,
    authorLogin: "octocat",
    authorAvatarUrl: "",
    headRef: "x",
    headSha: "s",
    baseRef: "main",
    labels: [],
    assigneeLogins: [],
    milestoneTitle: null,
    body: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    htmlUrl: "https://github.com/o/r/pull/1",
    commentCount: 0,
    reviewCommentCount: 0,
    commits: 1,
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    comments: [],
  };
  for (const cmd of ["github_list_pull_requests", "github_list_issues"])
    app.stubs.set(cmd, () => ({
      ok: { items: [item], hasNextPage: false, nextPage: null },
    }));
  for (const cmd of ["github_get_pull_request", "github_get_issue"])
    app.stubs.set(cmd, () => ({ ok: item }));
};
const signedOut = (repo: Repo, app: App) => {
  github(repo, app);
  app.stubs.set("github_get_auth_status", () => ({
    ok: { authenticated: false, username: null, avatarUrl: null, scopes: [] },
  }));
};
const deviceFlow = (repo: Repo, app: App) => {
  signedOut(repo, app);
  app.stubs.set("github_start_device_flow", () => ({
    ok: {
      deviceCode: "d",
      userCode: "ABCD-1234",
      verificationUri: "https://github.com/login/device",
      expiresIn: 900,
      interval: 0,
    },
  }));
};
const signIn = async (app: App) => {
  await run(app, "Sign in to GitHub");
  await app.page
    .getByRole("main")
    .getByRole("button", { name: /sign in|continue|authorize/i })
    .last()
    .click();
};
const changed = (repo: Repo) => {
  repo.write("README.md", "# Demo\nmore\n");
};
const staged = (repo: Repo) => {
  changed(repo);
  repo.git("add", "-A");
};
const stashed = (repo: Repo) => {
  changed(repo);
  repo.git("stash", "push", "-m", "my work");
};
const side = (repo: Repo) => {
  repo.git("branch", "side");
};
const diverged = (repo: Repo) => {
  repo.git("checkout", "-qb", "side");
  repo.commit("theirs", { "README.md": "theirs\n" });
  repo.git("checkout", "-q", "main");
  repo.commit("ours", { "README.md": "ours\n" });
};
const conflicted = (repo: Repo) => {
  diverged(repo);
  try {
    repo.git("merge", "side");
  } catch {}
};
const withRemote = (repo: Repo) => {
  repo.git("remote", "add", "origin", repo.path);
};
const gitflow = (repo: Repo) => {
  repo.git("branch", "develop");
  repo.git("config", "gitflow.branch.master", "main");
  repo.git("config", "gitflow.branch.develop", "develop");
  repo.git("config", "gitflow.prefix.feature", "feature/");
  repo.git("config", "gitflow.prefix.release", "release/");
  repo.git("config", "gitflow.prefix.hotfix", "hotfix/");
  repo.git("checkout", "-q", "develop");
};
const onFlow = (name: string, from: string) => (repo: Repo) => {
  gitflow(repo);
  repo.git("checkout", "-qb", name, from);
  repo.commit("feat: on it", { "x.txt": "x\n" });
};

/** Run a command from the palette. */
async function run({ page }: App, command: string) {
  const mac = await page.evaluate(() => /Mac/.test(navigator.userAgent));
  await page.keyboard.press(mac ? "Meta+k" : "Control+k");
  await page.getByLabel("Search commands").fill(command);
  await page
    .getByLabel("Commands", { exact: true })
    .getByText(command, { exact: true })
    .click();
}
const press = async ({ page }: App, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true }).first().click();
const dialog = async ({ page }: App, name: string | RegExp) =>
  page.getByRole("dialog").getByRole("button", { name }).click();
const section = async ({ page }: App, title: string) =>
  page.getByText(title, { exact: true }).first().click();
const showDiff = async (app: App) => {
  await app.page.getByText("README.md").first().click();
};
const fullDiff = async (app: App) => {
  await showDiff(app);
  await press(app, "Expand diff");
};
const conflictFile = async ({ page }: App, name: RegExp) =>
  page
    .getByRole("region", { name: "Resolve Conflicts" })
    .getByRole("button", { name })
    .first()
    .click();
const openConflict = async (app: App) => {
  await run(app, "Resolve Merge Conflicts");
  await conflictFile(app, /README\.md/);
};
const stashAction = (title: string) => async (app: App) => {
  await section(app, "Stashes");
  await app.page.getByText("my work").hover();
  await app.page.getByTitle(title).click();
};
const flow = async (app: App, action: string | RegExp) => {
  await section(app, "Gitflow");
  await press(app, action);
};
const startFlow = (kind: string) => async (app: App) => {
  await flow(app, kind);
  await app.page.getByRole("dialog").getByRole("textbox").first().fill("1.0.0");
  await dialog(app, /^Start/);
};
const finishFlow = (kind: string) => async (app: App) => {
  await flow(app, `Finish ${kind}`);
  await dialog(app, /^Finish/);
};
const history = async (app: App) => {
  await press(app, "History");
  await press(app, "List");
};
const browse = async (app: App) => {
  await app.page.setViewportSize({ width: 1700, height: 900 });
  await run(app, "Browse Repository Files");
};
const settings = async ({ page }: App) => {
  const mac = await page.evaluate(() => /Mac/.test(navigator.userAgent));
  await page.keyboard.press(mac ? "Meta+," : "Control+,");
};
const pushed = (kind: string) => async (app: App) => run(app, kind);

const table: Record<string, Row> = {
  // Opening
  open_repository: { welcome: true, act: (app) => openFirst(app) },
  is_git_repository: {
    quiet: "opening goes on and reports the reason itself",
  },
  close_repository: { quiet: "it cannot fail in the backend" },
  get_repository_status: { quiet: "only refreshes what is already shown" },
  get_repo_health_quick: { quiet: "the dot says the state is unknown" },

  // Staging
  get_staging_status: { setup: changed },
  stage_files: {
    setup: changed,
    act: async (app) => {
      await app.page.getByText("README.md").first().hover();
      await app.page.getByTitle("Stage file", { exact: true }).first().click();
    },
  },
  unstage_files: {
    setup: staged,
    act: async (app) => {
      await app.page.getByText("README.md").first().hover();
      await app.page
        .getByTitle("Unstage file", { exact: true })
        .first()
        .click();
    },
  },
  stage_all: { setup: changed, act: (app) => run(app, "Stage All") },
  get_file_diff: { setup: changed, act: showDiff },
  get_file_diff_hunks: { setup: changed, act: fullDiff },
  stage_hunks: {
    setup: changed,
    act: async (app) => {
      await fullDiff(app);
      await app.page.getByText("Stage hunk").first().click();
    },
  },
  unstage_hunks: {
    setup: staged,
    act: async (app) => {
      await fullDiff(app);
      await app.page.getByText("Unstage hunk").first().click();
    },
  },
  create_commit: {
    setup: staged,
    act: async (app) => {
      await app.page.getByPlaceholder("Commit message...").fill("feat: x");
      await press(app, "Commit");
    },
  },
  get_last_commit_message: {
    act: (app) => app.page.getByLabel("Amend last commit").click(),
  },
  suggest_commit_type: { quiet: "only a suggestion" },
  get_scope_suggestions: { quiet: "only a suggestion" },
  infer_scope_from_staged: { quiet: "only a suggestion" },

  // Commits
  get_commit_history: { act: history },
  search_commits: {
    act: async (app) => {
      await history(app);
      await app.page
        .getByPlaceholder(/search/i)
        .first()
        .fill("commit");
    },
  },
  get_commit_details: {
    act: async (app) => {
      await history(app);
      await app.page.getByText("fix: second commit").first().click();
    },
  },
  get_commit_file_diff: {
    act: async (app) => {
      await history(app);
      await app.page.getByText("fix: second commit").first().click();
      await app.page.getByText("util.ts").first().click();
    },
  },
  get_commit_graph: { act: (app) => press(app, "History") },
  get_undo_info: { quiet: "Undo is not offered" },
  undo_last_operation: {
    act: async (app) => {
      await press(app, "Undo");
      await app.page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Undo" })
        .click();
    },
  },

  // Remotes
  get_remotes: { quiet: "the preferred remote is tried instead" },
  fetch_from_remote: { setup: withRemote, act: pushed("Fetch") },
  push_to_remote: { setup: withRemote, act: pushed("Push") },
  pull_from_remote: { setup: withRemote, act: pushed("Pull") },

  // Branches
  list_branches: {},
  list_all_branches: {},
  create_branch: {
    act: async (app) => {
      await app.page.getByTitle("Create new branch").click();
      await app.page.getByRole("dialog").getByRole("textbox").fill("topic");
      await dialog(app, "Create");
    },
  },
  checkout_branch: {
    setup: side,
    act: async (app) => {
      await app.page.getByTitle("side", { exact: true }).hover();
      await app.page.getByTitle("Switch to branch").click();
    },
  },
  checkout_remote_branch: {
    setup: (repo) => {
      withRemote(repo);
      repo.git("fetch", "-q", "origin");
      repo.git("update-ref", "refs/remotes/origin/far", "HEAD");
    },
    act: async (app) => {
      await app.page.getByRole("radio", { name: "Remote" }).click();
      await app.page.getByTitle("origin/far", { exact: true }).hover();
      await app.page
        .getByTitle("origin/far", { exact: true })
        .locator("xpath=ancestor::*[.//*[@title='Switch to branch']][1]")
        .getByTitle("Switch to branch")
        .click();
    },
  },
  delete_branch: {
    setup: side,
    act: async (app) => {
      await app.page.getByTitle("side", { exact: true }).hover();
      await app.page.getByTitle("Delete branch").click();
    },
  },
  get_branches_ahead_behind: { quiet: "the row shows no counts" },
  merge_branch: {
    setup: side,
    act: async (app) => {
      await app.page.getByTitle("side", { exact: true }).hover();
      await app.page.getByTitle("Merge into current branch").click();
      await dialog(app, "Merge");
    },
  },
  get_merge_status: { quiet: "the merge itself then reports what is wrong" },
  abort_merge: {
    setup: diverged,
    act: async (app) => {
      await app.page.getByTitle("side", { exact: true }).hover();
      await app.page.getByTitle("Merge into current branch").click();
      await dialog(app, "Merge");
      await dialog(app, "Abort Merge");
    },
  },

  // Conflicts
  list_conflict_files: {
    setup: conflicted,
    act: (app) => run(app, "Resolve Merge Conflicts"),
  },
  get_conflict_content: { setup: conflicted, act: openConflict },
  resolve_conflict_with_side: {
    setup: (repo) => {
      repo.git("checkout", "-qb", "side");
      repo.commit("theirs", { "logo.bin": "\0theirs" });
      repo.git("checkout", "-q", "main");
      repo.commit("ours", { "logo.bin": "\0ours" });
      try {
        repo.git("merge", "side");
      } catch {}
    },
    act: async (app) => {
      await run(app, "Resolve Merge Conflicts");
      await conflictFile(app, /logo\.bin/);
      await press(app, "Use the version of side");
    },
  },
  resolve_conflict_file: {
    setup: conflicted,
    act: async (app) => {
      await openConflict(app);
      await app.page
        .getByRole("button", { name: /Accept Ours/ })
        .first()
        .click();
      await app.page.getByLabel("Mark file as resolved and stage it").click();
    },
  },

  // Stashes, tags, worktrees
  list_stashes: { act: (app) => section(app, "Stashes") },
  stash_save: {
    setup: changed,
    act: async (app) => {
      await app.page.getByTitle("Save new stash").click();
      await dialog(app, "Stash");
    },
  },
  stash_apply: { setup: stashed, act: stashAction("Apply (keep stash)") },
  stash_pop: { setup: stashed, act: stashAction("Pop (apply and remove)") },
  stash_drop: {
    setup: stashed,
    act: async (app) => {
      await stashAction("Drop (discard)")(app);
      await app.page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Drop" })
        .click();
    },
  },
  list_tags: { act: (app) => section(app, "Tags") },
  create_tag: {
    act: async (app) => {
      await app.page.getByTitle("Create new tag").click();
      await app.page.getByLabel("Tag name").fill("v1");
      await dialog(app, "Create");
    },
  },
  delete_tag: {
    setup: (repo) => void repo.git("tag", "v1"),
    act: async (app) => {
      await section(app, "Tags");
      await app.page.getByText("v1", { exact: true }).hover();
      await app.page.getByTitle("Delete tag").click();
      await app.page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Delete" })
        .click();
    },
  },
  list_worktrees: { act: (app) => section(app, "Worktrees") },
  create_worktree: {
    act: async (app) => {
      await app.page.getByTitle("Create new worktree").click();
      await app.page.getByLabel("Worktree Name").fill("wt");
      await app.page.getByLabel("Directory", { exact: true }).fill("/tmp/wt");
      await dialog(app, "Create");
    },
  },
  delete_worktree: {
    setup: (repo) =>
      void repo.git("worktree", "add", "-q", `${repo.path}-wt`, "-b", "wt"),
    act: async (app) => {
      await section(app, "Worktrees");
      await app.page.getByTitle("Delete worktree").click();
      await dialog(app, "Delete");
    },
  },

  // Gitflow
  get_gitflow_status: { act: (app) => section(app, "Gitflow") },
  init_gitflow: {
    act: async (app) => {
      await section(app, "Gitflow");
      await press(app, "Initialize Gitflow");
      await dialog(app, /^Initialize/);
    },
  },
  start_feature: { setup: gitflow, act: startFlow("Feature") },
  start_release: { setup: gitflow, act: startFlow("Release") },
  start_hotfix: {
    setup: (repo) => {
      gitflow(repo);
      repo.git("checkout", "-q", "main");
    },
    act: startFlow("Hotfix"),
  },
  abort_gitflow: {
    setup: onFlow("feature/x", "develop"),
    act: async (app) => {
      await flow(app, "Abort current flow");
      await app.page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Abort" })
        .click();
    },
  },
  finish_feature: {
    setup: onFlow("feature/x", "develop"),
    act: finishFlow("Feature"),
  },
  finish_release: {
    setup: onFlow("release/1.0.0", "develop"),
    act: finishFlow("Release"),
  },
  finish_hotfix: {
    setup: onFlow("hotfix/1.0.1", "main"),
    act: finishFlow("Hotfix"),
  },

  // Files, insights, changelog
  list_repo_files: { act: browse },
  read_repo_file: {
    act: async (app) => {
      await browse(app);
      await app.page.getByText("README.md").last().click();
    },
  },
  generate_changelog_cmd: {
    act: async (app) => {
      await run(app, "Generate Changelog");
      await app.page.getByLabel(/^From/).fill("HEAD~1");
      await press(app, "Generate Changelog");
    },
  },
  get_repo_insights: { act: (app) => run(app, "Show Insights Dashboard") },
  get_branch_health: { act: (app) => run(app, "Show Insights Dashboard") },

  // Settings
  get_git_global_config: {
    act: async (app) => {
      await settings(app);
      await app.page.getByRole("tab", { name: "Git" }).click();
    },
  },
  set_git_global_config: {
    act: async (app) => {
      await settings(app);
      await app.page.getByRole("tab", { name: "Git" }).click();
      const name = app.page.getByLabel(/user name|^name/i).first();
      await name.fill("Someone");
      await name.blur();
    },
  },
  set_window_decorations: { quiet: "purely visual, applied again at start" },
  get_default_window_decorations: { quiet: "purely visual" },
  discover_extensions: { err: why("discover_extensions") },

  // Welcome page
  clone_repository: {
    welcome: true,
    act: async (app) => {
      await app.page
        .getByRole("main")
        .getByRole("button", { name: "Clone Repository" })
        .click();
      await app.page.getByLabel("Repository URL").fill("https://h.test/o/r");
      app.dialogAnswers.push("/tmp");
      await press(app, "Choose folder");
      await press(app, "Clone");
    },
  },

  // GitHub
  github_get_auth_status: { quiet: "the user is asked to sign in" },
  github_detect_remotes: { quiet: "the repository counts as not on GitHub" },
  github_check_rate_limit: { quiet: "only warns before the limit" },
  github_start_device_flow: { setup: signedOut, act: signIn },
  github_poll_auth: { setup: deviceFlow, act: signIn },
  github_sign_out: {
    setup: github,
    act: (app) => run(app, "Sign out of GitHub"),
  },
  github_list_pull_requests: {
    setup: github,
    act: (app) => run(app, "View Pull Requests"),
  },
  github_list_issues: { setup: github, act: (app) => run(app, "View Issues") },
  github_get_pull_request: {
    setup: github,
    act: async (app) => {
      await run(app, "View Pull Requests");
      await app.page.getByText("First").click();
    },
  },
  github_get_issue: {
    setup: github,
    act: async (app) => {
      await run(app, "View Issues");
      await app.page.getByText("First").click();
    },
  },
  github_merge_pull_request: {
    setup: github,
    act: async (app) => {
      await run(app, "View Pull Requests");
      await app.page.getByText("First").click();
      await press(app, "Merge");
      await press(app, "Merge Pull Request");
    },
  },
  github_get_branch_info_for_pr: {
    setup: github,
    act: (app) => run(app, "Create Pull Request"),
  },
  github_create_pull_request: {
    setup: (repo, app) => {
      github(repo, app);
      repo.git("checkout", "-qb", "topic");
    },
    act: async (app) => {
      await run(app, "Create Pull Request");
      await app.page.getByLabel("Title").fill("x");
      await app.page
        .getByRole("main")
        .getByRole("button", { name: "Create Pull Request" })
        .click();
    },
  },
};

async function openFirst(app: App) {
  app.dialogAnswers.push(".");
  await app.page
    .getByRole("main")
    .getByRole("button", { name: "Open Repository" })
    .click();
}

for (const [cmd, row] of Object.entries(table)) {
  if (row.quiet) continue;
  test(`says why ${cmd} failed`, async ({ app, repo, page }) => {
    row.setup?.(repo, app);
    app.stubs.set(cmd, () => ({
      err: row.err ?? { type: "OperationFailed", message: why(cmd) },
    }));
    if (row.welcome) await app.launch();
    else await app.open(repo);
    await row.act?.(app, repo);

    await expect(page.getByText(row.sees ?? why(cmd)).first()).toBeVisible();

    // The user can carry on: any dialog closes, and the palette opens.
    for (const role of ["alertdialog", "dialog"] as const)
      if (await page.getByRole(role).isVisible()) {
        await page.keyboard.press("Escape");
        await expect(page.getByRole(role)).toBeHidden();
      }
    const mac = await page.evaluate(() => /Mac/.test(navigator.userAgent));
    await page.keyboard.press(mac ? "Meta+k" : "Control+k");
    await expect(page.getByLabel("Search commands")).toBeVisible();

    // Logging the failure is fine, a rejection nobody handled is not.
    app.problems = app.problems.filter((p) => p.startsWith("uncaught"));
  });
}

test("covers every command", () => {
  /** Not driven here: covered by the tests of their component, or unused. */
  const elsewhere = [
    "validate_conventional_commit",
    "stage_file",
    "unstage_file",
    "unstage_all",
    "stage_lines",
    "unstage_lines",
    "get_recent_checkouts",
    "batch_delete_branches",
    "get_file_base64",
    "get_commit_file_base64",
    "fetch_nuget_info",
    "cancel_clone",
    "git_init",
    "list_gitignore_templates",
    "get_gitignore_template",
    "detect_project_type",
    "write_init_files",
    "extension_fetch_manifest",
    "extension_install",
    "extension_uninstall",
    "extension_cancel_install",
    "open_in_terminal",
  ];
  const bindings = readFileSync("src/bindings.ts", "utf8");
  const commands = [
    ...bindings.matchAll(/__TAURI_INVOKE(?:<[^>]*>)?\("(\w+)"/g),
  ].map((m) => m[1]);
  const known = [...Object.keys(table), ...elsewhere];
  expect(commands.length).toBeGreaterThan(100);
  expect(commands.filter((c) => !known.includes(c))).toEqual([]);
});
