import { type App, expect, type Repo, test } from "./fixtures";

const label = { name: "bug", color: "d73a4a", description: null };
const pull = (number: number, more = {}) => ({
  number,
  title: `Pull ${number}`,
  state: "open",
  draft: false,
  merged: false,
  authorLogin: "octocat",
  authorAvatarUrl: "",
  headRef: "feature/x",
  headSha: "sha-1",
  baseRef: "main",
  labels: [label],
  body: "Some *text*",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  htmlUrl: `https://github.com/o/r/pull/${number}`,
  commentCount: 0,
  reviewCommentCount: 0,
  commits: 1,
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  comments: [],
  ...more,
});
const issue = (number: number) => ({
  number,
  title: `Issue ${number}`,
  state: "open",
  authorLogin: "octocat",
  authorAvatarUrl: "",
  labels: [label],
  assigneeLogins: [],
  milestoneTitle: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  htmlUrl: `https://github.com/o/r/issues/${number}`,
  commentCount: 0,
});
const page = (items: unknown[], nextPage: number | null = null) => ({
  ok: { items, hasNextPage: nextPage !== null, nextPage },
});

/** Open a repository with a GitHub remote, signed in, without any network. */
async function signedIn(app: App, repo: Repo) {
  repo.git("remote", "add", "origin", "https://github.com/o/r.git");
  // Nothing may reach the network or the keychain: unstubbed calls fail.
  for (const cmd of [
    "github_start_device_flow",
    "github_poll_auth",
    "github_sign_out",
    "github_list_pull_requests",
    "github_get_pull_request",
    "github_merge_pull_request",
    "github_create_pull_request",
    "github_list_issues",
    "github_get_issue",
  ])
    app.stubs.set(cmd, () => ({
      err: { type: "Internal", message: `${cmd} is not stubbed` },
    }));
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
  await app.open(repo);
}

/** Run a command from the palette. */
async function run(app: App, command: string) {
  // The app follows the emulated user agent, "ControlOrMeta" the host system
  const mac = await app.page.evaluate(() => /Mac/.test(navigator.userAgent));
  await app.page.keyboard.press(mac ? "Meta+k" : "Control+k");
  await app.page.getByLabel("Search commands").fill(command);
  await app.page
    .getByLabel("Commands", { exact: true })
    .getByText(command, { exact: true })
    .click();
}

const sent = (app: App, cmd: string) =>
  app.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

test("shows a new pull request instead of the form", async ({
  app,
  page,
  repo,
}) => {
  repo.git("checkout", "-q", "-b", "feature/add-login");
  await signedIn(app, repo);
  app.stubs.set("github_create_pull_request", (args) => ({
    ok: { number: 7, htmlUrl: "", title: args.title, state: "open" },
  }));
  app.stubs.set("github_get_pull_request", () => ({ ok: pull(7) }));
  await run(app, "Create Pull Request");
  await expect(page.getByLabel("Title")).toHaveValue("Add login");
  await page.getByLabel("Base branch").fill("develop");
  await page
    .getByRole("main")
    .getByRole("button", { name: "Create Pull Request" })
    .click();
  await expect(page.getByRole("heading", { name: "Pull 7" })).toBeVisible();
  await expect(page.getByText("1 file", { exact: true })).toBeVisible();
  expect(sent(app, "github_create_pull_request")).toMatchObject([
    { head: "feature/add-login", base: "develop", title: "Add login" },
  ]);
  await expect(page.getByLabel("Title")).toBeHidden();
});

test("sends the merge message as a title and a body", async ({
  app,
  page: ui,
  repo,
}) => {
  await signedIn(app, repo);
  app.stubs.set("github_list_pull_requests", () => page([pull(1)]));
  app.stubs.set("github_get_pull_request", () => ({ ok: pull(1) }));
  app.stubs.set("github_merge_pull_request", () => ({
    ok: { merged: true, sha: "x", message: "" },
  }));
  await run(app, "View Pull Requests");
  await ui.getByText("Pull 1").click();
  await ui.getByRole("button", { name: "Merge", exact: true }).click();
  await ui.getByLabel(/Commit message/).fill("Add login\n\nWith a form.");
  await ui.getByRole("button", { name: "Merge Pull Request" }).click();
  await expect(ui.getByRole("dialog")).toBeHidden();
  expect(sent(app, "github_merge_pull_request")).toMatchObject([
    { commitTitle: "Add login", commitMessage: "With a form." },
  ]);
});

test("reloads a pull request whose head has moved", async ({
  app,
  page: ui,
  repo,
}) => {
  await signedIn(app, repo);
  let headSha = "sha-1";
  app.stubs.set("github_list_pull_requests", () => page([pull(1)]));
  app.stubs.set("github_get_pull_request", () => ({
    ok: pull(1, { headSha }),
  }));
  app.stubs.set("github_merge_pull_request", (args) =>
    args.sha === headSha
      ? { ok: { merged: true, sha: "x", message: "" } }
      : { err: { type: "HeadChanged", message: "Head branch was modified" } },
  );
  await run(app, "View Pull Requests");
  await ui.getByText("Pull 1").click();
  await expect(ui.getByRole("heading", { name: "Pull 1" })).toBeVisible();
  headSha = "sha-2";
  await ui.getByRole("button", { name: "Merge", exact: true }).click();
  const loads = () => sent(app, "github_get_pull_request").length;
  const before = loads();
  const merge = ui.getByRole("button", { name: "Merge Pull Request" });
  await merge.click();
  await expect(ui.getByText(/Head branch was modified/)).toBeVisible();
  await expect.poll(loads).toBeGreaterThan(before);
  await merge.click();
  await expect(ui.getByText("Pull request #1 merged")).toBeVisible();
});

test("finds issues behind a page of pull requests", async ({
  app,
  page: ui,
  repo,
}) => {
  await signedIn(app, repo);
  // The backend drops pull requests, so a page can be empty but not the last.
  app.stubs.set("github_list_issues", (args) =>
    args.page === 3 ? page([issue(9)]) : page([], Number(args.page) + 1),
  );
  await run(app, "View Issues");
  await expect(ui.getByText("Issue 9")).toBeVisible();
});

test("keeps the list when the next page fails", async ({
  app,
  page: ui,
  repo,
}) => {
  await signedIn(app, repo);
  let broken = true;
  app.stubs.set("github_list_pull_requests", (args) => {
    if (args.page === 1)
      return page(
        Array.from({ length: 5 }, (_, i) => pull(i + 1)),
        2,
      );
    return broken
      ? { err: { type: "NetworkError", message: "offline" } }
      : page([pull(99)]);
  });
  await run(app, "View Pull Requests");
  const retry = ui.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await expect(ui.getByText("Pull 1", { exact: true })).toBeVisible();
  // One attempt and one automatic retry, not a request loop
  expect(
    sent(app, "github_list_pull_requests").filter((a) => a.page === 2),
  ).toHaveLength(2);
  broken = false;
  await retry.focus();
  await ui.keyboard.press("Enter");
  await expect(ui.getByText("Pull 99")).toBeVisible();
  await expect(ui.locator("[data-virtuoso-scroller]")).toBeFocused();
});

test("says a closed draft is closed", async ({ app, page: ui, repo }) => {
  await signedIn(app, repo);
  app.stubs.set("github_list_pull_requests", () =>
    page([pull(1, { state: "closed", draft: true })]),
  );
  await run(app, "View Pull Requests");
  await expect(ui.getByLabel("Closed", { exact: true })).toBeVisible();
  await expect(ui.getByText("Draft")).toBeHidden();
});

test("names the remote selector", async ({ app, page: ui, repo }) => {
  repo.git("remote", "add", "fork", "https://github.com/me/r.git");
  await signedIn(app, repo);
  app.stubs.set("github_list_pull_requests", () => page([pull(1)]));
  app.stubs.set("github_list_issues", () => page([issue(1)]));
  const selector = ui.getByRole("combobox", { name: "Repository" });
  await run(app, "View Pull Requests");
  await expect(selector).toHaveCount(1);
  // Issues take the place of the pull requests, with a selector of their own.
  await run(app, "View Issues");
  await expect(ui.getByRole("region", { name: "Issues" })).toBeVisible();
  await expect(selector).toHaveCount(1);
  await run(app, "Create Pull Request");
  await expect(ui.getByLabel("Base branch")).toBeVisible();
});

test("asks before closing a pull request being written", async ({
  app,
  page: ui,
  repo,
}) => {
  await signedIn(app, repo);
  app.stubs.set("github_get_branch_info_for_pr", () => ({
    ok: { suggestedTitle: "Demo", defaultBase: "main", commitMessages: [] },
  }));
  await run(app, "Create Pull Request");
  await expect(ui.getByLabel("Title")).toHaveValue("Demo");
  await ui.getByLabel("Title").fill("Add the login page");
  // Another tool would take its place.
  await run(app, "Show Insights Dashboard");
  await ui.getByRole("button", { name: "Stay" }).click();
  await expect(ui.getByRole("dialog")).toHaveCount(0);
  await expect(ui.getByLabel("Title")).toHaveValue("Add the login page");
  await ui.getByRole("button", { name: "Close blade" }).click();
  await ui.getByRole("button", { name: "Discard Changes" }).click();
  await expect(ui.getByLabel("Title")).toHaveCount(0);
});

test("notices a GitHub remote added while the repository is open", async ({
  app,
  page: ui,
  repo,
}) => {
  await signedIn(app, repo);
  app.stubs.set("github_list_pull_requests", () => page([pull(1)]));
  repo.git("remote", "add", "mirror", "https://github.com/m/r.git");
  // Back from the terminal
  await ui.evaluate(() => window.dispatchEvent(new Event("focus")));
  await run(app, "View Pull Requests");
  await expect(ui.getByLabel("Repository", { exact: true })).toContainText(
    "m/r",
  );
});

test("keeps the remaining requests up to date", async ({
  app,
  page: ui,
  repo,
}) => {
  // Wide enough for the toolbar to show the GitHub button
  await ui.setViewportSize({ width: 2000, height: 900 });
  await signedIn(app, repo);
  await expect(ui.getByLabel(/4999 requests remaining/)).toBeVisible();
  app.stubs.set("github_list_pull_requests", () => page([pull(1)]));
  app.stubs.set("github_check_rate_limit", () => ({
    ok: { limit: 5000, remaining: 4998, reset: 0, used: 2 },
  }));
  await run(app, "View Pull Requests");
  await expect(ui.getByLabel(/4998 requests remaining/)).toBeVisible();
});

test("does not offer a detached commit as a pull request", async ({
  app,
  page,
  repo,
}) => {
  repo.git("checkout", "-q", "--detach");
  await signedIn(app, repo);
  await run(app, "Create Pull Request");
  await expect(page.getByText(/No branch is checked out/)).toBeVisible();
  await expect(
    page.getByRole("main").getByText("no branch", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Title").fill("Anything");
  await expect(
    page.getByRole("main").getByRole("button", { name: "Create Pull Request" }),
  ).toBeDisabled();
});

test("says why the pull request form could not be prepared", async ({
  app,
  page,
  repo,
}) => {
  repo.git("checkout", "-q", "-b", "feature/add-login");
  await signedIn(app, repo);
  app.stubs.set("github_get_branch_info_for_pr", () => ({
    err: { type: "Internal", message: "object not found" },
  }));
  await run(app, "Create Pull Request");
  await expect(page.getByRole("alert")).toContainText("object not found");
  await expect(page.getByLabel("Title")).toHaveValue("Add login");
});

for (const end of ["revokes the token", "signs out"])
  test(`stops asking GitHub when the user ${end}`, async ({
    app,
    page: ui,
    repo,
  }) => {
    await signedIn(app, repo);
    let isSignedIn = true;
    app.stubs.set("github_list_pull_requests", () =>
      isSignedIn ? page([pull(1)]) : { err: { type: "NotAuthenticated" } },
    );
    app.stubs.set("github_sign_out", () => ({ ok: null }));
    await run(app, "View Pull Requests");
    await expect(ui.getByText("Pull 1")).toBeVisible();
    isSignedIn = false;
    if (end === "signs out") await run(app, "Sign out of GitHub");
    else await ui.getByRole("tab", { name: "Closed" }).click();
    await expect(ui.getByText("Not signed in")).toBeVisible();
    const requests = sent(app, "github_list_pull_requests").length;
    expect(requests).toBeLessThan(5);
    // The list is back once signed in again
    isSignedIn = true;
    app.stubs.set("github_start_device_flow", () => ({
      ok: {
        userCode: "WDJB-MJHT",
        verificationUri: "https://github.com/login/device",
        deviceCode: "d",
        expiresIn: 900,
        interval: 1,
      },
    }));
    app.stubs.set("github_poll_auth", () => ({
      ok: { username: "octocat", avatarUrl: null, scopes: ["repo"] },
    }));
    await ui.getByRole("button", { name: "Sign In", exact: true }).click();
    await ui.getByRole("button", { name: "Continue" }).click();
    await ui.getByRole("button", { name: "Done" }).click();
    await expect(ui.getByText("Pull 1")).toBeVisible();
  });

test("keeps the pull request and the merge message when offline", async ({
  app,
  page: ui,
  repo,
}) => {
  await signedIn(app, repo);
  let isOffline = false;
  const offline = { err: { type: "NetworkError", message: "offline" } };
  app.stubs.set("github_list_pull_requests", () => page([pull(1)]));
  app.stubs.set("github_get_pull_request", () =>
    isOffline ? offline : { ok: pull(1) },
  );
  app.stubs.set("github_merge_pull_request", () => offline);
  await run(app, "View Pull Requests");
  await ui.getByText("Pull 1").click();
  await ui.getByRole("button", { name: "Merge", exact: true }).click();
  await ui.getByLabel(/Commit message/).fill("Add login");
  isOffline = true;
  const loads = () => sent(app, "github_get_pull_request").length;
  const before = loads();
  await ui.getByRole("button", { name: "Merge Pull Request" }).click();
  await expect(ui.getByText("Merge failed: offline")).toBeVisible();
  // The refresh and its automatic retry
  await expect.poll(loads).toBe(before + 2);
  await expect(ui.getByText("Failed to load pull request")).toHaveCount(0);
  await expect(ui.getByLabel(/Commit message/)).toHaveValue("Add login");
});

test("signs in again without losing the pull request being written", async ({
  app,
  page: ui,
  repo,
}) => {
  repo.git("checkout", "-q", "-b", "feature/x");
  await signedIn(app, repo);
  app.stubs.set("github_create_pull_request", () => ({
    err: { type: "NotAuthenticated" },
  }));
  await run(app, "Create Pull Request");
  await ui.getByLabel("Title").fill("Add the login page");
  await ui
    .getByRole("main")
    .getByRole("button", { name: "Create Pull Request" })
    .click();
  await ui.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(ui.getByText("Choose permissions")).toBeVisible();
  await expect(ui.getByLabel("Title")).toHaveValue("Add the login page");
});

test("shows the age and the labels of a pull request in a narrow list", async ({
  app,
  page: ui,
  repo,
}) => {
  await signedIn(app, repo);
  const names = ["good first issue", "help wanted", "needs a decision"];
  app.stubs.set("github_list_pull_requests", () =>
    page([pull(1, { labels: names.map((name) => ({ ...label, name })) })]),
  );
  app.stubs.set("github_get_pull_request", () => ({ ok: pull(1) }));
  await run(app, "View Pull Requests");
  await ui.getByText("Pull 1").click();
  const list = ui.getByRole("region", { name: "Pull Requests" });
  const time = await list.locator("time").boundingBox();
  expect(time?.height).toBeLessThan(20);
  const right = await list.boundingBox().then((b) => b && b.x + b.width);
  for (const name of names) {
    const box = await list.getByText(name).boundingBox();
    expect(box && box.x + box.width, name).toBeLessThanOrEqual(right ?? 0);
  }
});
