import { type App, expect, type Repo, test } from "./fixtures";

/** Keep the next replies of a command back until the returned call. */
function hold(app: App, ...commands: string[]) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  for (const cmd of commands)
    app.stubs.set(cmd, async (args) => {
      await released;
      return app.backend.call(cmd, args);
    });
  return release;
}

test("does not call the lists of the sidebar empty before they are read", async ({
  app,
  page,
  repo,
}) => {
  repo.git("tag", "v1");
  const release = hold(
    app,
    "list_tags",
    "list_stashes",
    "list_all_branches",
    "list_worktrees",
  );
  await app.open(repo);
  await expect(page.getByText("Loading branches...")).toBeVisible();
  const tags = page.locator('[data-section-id="tags"]');
  await tags.getByText("Tags", { exact: true }).click();
  await expect(tags.getByText("Loading tags...")).toBeVisible();
  await expect(page.getByText("No tags yet")).toHaveCount(0);
  await expect(page.getByText("Nothing stashed!")).toHaveCount(0);
  await expect(page.getByTestId("sidebar-section-count")).toHaveCount(0);

  release();
  await expect(tags.getByText("v1")).toBeVisible();
  await expect(page.getByTestId("sidebar-section-count")).toHaveText([
    "1",
    "0",
    "1",
    "1",
  ]);
  await expect(page.getByText("Loading")).toHaveCount(0);
});

test("reads a list of the sidebar again after a failure", async ({
  app,
  page,
  repo,
}) => {
  for (const cmd of ["list_tags", "list_worktrees"])
    app.stubs.set(cmd, () => ({
      err: { type: "OperationFailed", message: "disk not ready" },
    }));
  await app.open(repo);
  for (const [id, title, row, cmd] of [
    ["tags", "Tags", "v1", "list_tags"],
    ["worktree-panel", "Worktrees", "main", "list_worktrees"],
  ]) {
    const section = page.locator(`[data-section-id$="${id}"]`);
    await section.getByText(title, { exact: true }).click();
    await expect(section.getByRole("alert")).toContainText("disk not ready");
    await expect(section.getByText(/^No /)).toHaveCount(0);
    if (id === "tags") repo.git("tag", "v1");
    await expect(section.getByRole("alert")).toBeVisible();
    // Only this one: the new tag has every list read again
    app.stubs.delete(cmd);
    await section.getByRole("button", { name: "Retry" }).click();
    await expect(section.getByText(row).first()).toBeVisible();
    await expect(section.getByRole("alert")).toHaveCount(0);
  }
});

test("can stash while the list of stashes is refreshed", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  repo.write("README.md", "# changed\n");
  await expect(page.getByTestId("sidebar-section-count").first()).toBeVisible();
  const release = hold(app, "list_stashes");
  repo.git("branch", "other"); // refreshes every list
  await expect
    .poll(() => app.calls.filter((c) => c.cmd === "list_stashes").length)
    .toBeGreaterThan(1);
  await page.getByRole("button", { name: "Save new stash" }).click();
  await page.getByRole("button", { name: "Stash", exact: true }).click();
  await expect.poll(() => repo.git("stash", "list")).not.toBe("");
  release();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("creates a worktree once when the list is refreshed meanwhile", async ({
  app,
  page,
  repo,
  tmp,
}) => {
  await app.open(repo);
  const count = (cmd: string) => app.calls.filter((c) => c.cmd === cmd).length;
  await expect(page.getByTestId("sidebar-section-count").first()).toBeVisible();
  const release = hold(app, "create_worktree");
  await page.getByRole("button", { name: "Create new worktree" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/name/i).first().fill("wt");
  await dialog.getByLabel("Directory", { exact: true }).fill(`${tmp}/wt`);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "Creating..." }),
  ).toBeDisabled();
  const before = count("list_worktrees");
  repo.git("branch", "other");
  await expect.poll(() => count("list_worktrees")).toBeGreaterThan(before);
  await expect(page.getByText("other", { exact: true }).first()).toBeAttached();
  await expect(
    dialog.getByRole("button", { name: "Creating..." }),
  ).toBeDisabled();
  release();
  await expect(dialog).toHaveCount(0);
  expect(count("create_worktree")).toBe(1);
});

for (const [cmd, open, busy] of [
  [
    "create_branch",
    async ({ page }) => {
      await page.getByRole("button", { name: "Create new branch" }).click();
      await page.getByRole("dialog").getByRole("textbox").first().fill("mine");
      await page.keyboard.press("Enter");
    },
    "Creating...",
  ],
  [
    "delete_worktree",
    async ({ page }, repo) => {
      repo.git("worktree", "add", "-q", "-b", "wt", "../wt");
      await page.locator("summary", { hasText: "Worktrees" }).click();
      await page.getByText("wt", { exact: true }).first().hover();
      await page.getByRole("button", { name: "Delete worktree" }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Delete", exact: true })
        .click();
    },
    "Deleting...",
  ],
  [
    "init_gitflow",
    async ({ page }) => {
      await page.locator("summary", { hasText: "Gitflow" }).click();
      await page.getByRole("button", { name: "Initialize Gitflow" }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Initialize Gitflow" })
        .click();
    },
    "Initializing...",
  ],
] as [string, (app: App, repo: Repo) => Promise<void>, string][])
  test(`${cmd} is sent once when the lists are refreshed meanwhile`, async ({
    app,
    page,
    repo,
  }) => {
    await app.open(repo);
    await expect(
      page.getByTestId("sidebar-section-count").first(),
    ).toBeVisible();
    const release = hold(app, cmd);
    await open(app, repo);
    const button = page.getByRole("dialog").getByRole("button", { name: busy });
    await expect(button).toBeDisabled();
    repo.git("branch", "other"); // refreshes every list
    await expect(
      page.getByText("other", { exact: true }).first(),
    ).toBeAttached();
    // Long enough for the lists that are still being read
    await expect
      .poll(() => app.calls.filter((c) => c.cmd === "list_worktrees").length)
      .toBeGreaterThan(1);
    await expect(button).toBeDisabled();
    release();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

test("shows changes while files keep changing on a slow disk", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  await expect(page.getByText("All clear!")).toBeVisible();
  for (const cmd of ["get_staging_status", "get_repository_status"])
    app.stubs.set(cmd, async (args) => {
      const reply = await app.backend.call(cmd, args);
      await new Promise((r) => setTimeout(r, 1500));
      return reply;
    });
  // A build or a test runner in watch mode
  let n = 0;
  const build = setInterval(() => repo.write("out.log", `${n++}\n`), 300);
  try {
    await expect(page.getByText("out.log").first()).toBeVisible();
  } finally {
    clearInterval(build);
  }
});
