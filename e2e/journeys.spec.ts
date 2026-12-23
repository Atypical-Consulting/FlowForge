import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { type App, expect, type Repo, test } from "./fixtures";

/** Whole journeys through the UI, checked with the git command line. */

/** Run a command from the palette. */
async function run(page: Page, command: string) {
  // The app follows the emulated user agent, "ControlOrMeta" the host system
  const mac = await page.evaluate(() => /Mac/.test(navigator.userAgent));
  await page.keyboard.press(mac ? "Meta+k" : "Control+k");
  await page.getByLabel("Search commands").fill(command);
  await page
    .getByLabel("Commands", { exact: true })
    .getByText(command, { exact: true })
    .click();
}

const section = (page: Page, id: string) =>
  page.locator(`details[data-section-id="${id}"]`);

const current = (repo: Repo) => repo.git("branch", "--show-current");

/** `repo` pushed to a bare server that a colleague cloned too. */
function withColleague(
  repo: Repo,
  createRepo: (name?: string, options?: { bare?: boolean }) => Repo,
  tmp: string,
) {
  const server = createRepo("server", { bare: true });
  repo.git("remote", "add", "origin", server.path);
  repo.git("push", "-qu", "origin", "main");
  repo.git("clone", "-q", server.path, join(tmp, "colleague"));
  return { server, colleague: createRepo("colleague") };
}

/** Wide enough for the toolbar to show every action. */
const WIDE = { width: 1700, height: 900 };

const toolbar = (page: Page, icon: string) =>
  page
    .getByRole("button")
    .filter({ has: page.locator(`svg.lucide-${icon}`) })
    .first();

test("branch: create, commit, merge and delete", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  const branches = section(page, "branches");
  const dialog = page.getByRole("dialog");

  await page.getByTitle("Create new branch").click();
  await dialog.getByLabel("Branch name").fill("feature/login");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByLabel("Branch: feature/login")).toBeVisible();
  expect(current(repo)).toBe("feature/login");

  repo.commit("feat: login", { "login.txt": "x\n" });
  await branches.getByTitle("main", { exact: true }).hover();
  await branches.getByTitle("Switch to branch").first().click();
  await expect(page.getByLabel("Branch: main")).toBeVisible();
  expect(current(repo)).toBe("main");
  expect(existsSync(join(repo.path, "login.txt"))).toBe(false);

  await branches.getByTitle("feature/login", { exact: true }).hover();
  await branches.getByTitle("Merge into current branch").first().click();
  await dialog.getByRole("button", { name: "Merge" }).click();
  await expect(dialog.getByText("Fast-forwarded successfully")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).last().click();
  expect(repo.git("rev-parse", "main")).toBe(
    repo.git("rev-parse", "feature/login"),
  );

  await expect(
    branches.getByTitle("Merged into the current branch"),
  ).toBeVisible();
  await branches.getByTitle("feature/login", { exact: true }).hover();
  await branches.getByTitle("Delete branch").first().click();
  await expect(
    branches.getByTitle("feature/login", { exact: true }),
  ).toBeHidden();
  expect(repo.git("branch", "--list", "feature/login")).toBe("");
});

test("branch: a merge with conflicts is resolved and committed", async ({
  app,
  page,
  repo,
}) => {
  repo.git("checkout", "-q", "-b", "theirs");
  repo.commit("docs: theirs", { "README.md": "# Theirs\n" });
  repo.git("checkout", "-q", "main");
  repo.commit("docs: ours", { "README.md": "# Ours\n" });
  await app.open(repo);
  const branches = section(page, "branches");

  await branches.getByTitle("theirs", { exact: true }).hover();
  await branches.getByTitle("Merge into current branch").first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Merge" }).click();
  await expect(dialog.getByText("README.md")).toBeVisible();
  await dialog.getByRole("button", { name: "Open Conflict Resolver" }).click();

  await resolver(page).getByText("README.md").first().click();
  await page
    .getByRole("button", { name: /theirs/i })
    .first()
    .click();
  await page.getByLabel("Mark file as resolved and stage it").click();
  await expect(page.getByText("No merge conflicts detected")).toBeVisible();
  expect(repo.read("README.md")).toBe("# Theirs\n");

  await page.getByRole("button", { name: "Commit", exact: true }).click();
  await expect
    .poll(() => repo.git("log", "-1", "--format=%P").split(" ").length)
    .toBe(2);
  expect(repo.git("status", "--porcelain")).toBe("");
});

test("stashes are in the history, and used from there", async ({
  app,
  page,
  repo,
}) => {
  const stash = (text: string) => {
    repo.write("README.md", text);
    repo.git("stash", "push", "-m", text);
  };
  stash("older work");
  stash("latest work");
  await app.open(repo);
  await page.getByRole("button", { name: "History" }).click();
  const history = page.getByRole("grid", { name: "Commits" });
  const row = (text: string) => history.getByRole("row", { name: text });
  await expect(history.getByRole("row")).toHaveCount(5);
  await expect(row("On main: latest work")).toContainText("stash@{0}");

  const choose = async (text: string, item: string) => {
    await row(text).click({ button: "right" });
    await page.getByRole("menuitem", { name: item }).click();
  };
  await choose("On main: older work", "Drop (discard)");
  await page.getByRole("button", { name: "Drop", exact: true }).click();
  await expect(row("On main: older work")).toHaveCount(0);
  expect(repo.git("stash", "list").trim().split("\n")).toHaveLength(1);

  // It cannot be applied: that is said here, whatever the sidebar shows
  repo.write("README.md", "in the way");
  await choose("On main: latest work", "Apply (keep stash)");
  await expect(page.getByText(/also changed/).last()).toBeVisible();
  repo.git("checkout", "--", ".");
  await choose("On main: latest work", "Pop (apply and remove)");
  await expect(row("On main: latest work")).toHaveCount(0);
  await expect(row("Uncommitted changes")).toBeVisible();
  expect(repo.read("README.md")).toBe("latest work");
});

test("stash: save, apply, drop and pop", async ({ app, page, repo }) => {
  repo.write("README.md", "# Changed\n");
  repo.write("new.txt", "untracked\n");
  await app.open(repo);
  const stashes = section(page, "stashes");
  const dialog = page.getByRole("dialog");

  await page.getByTitle("Save new stash").click();
  await dialog.getByLabel("Message (optional)").fill("both files");
  await dialog.getByLabel("Include untracked files").check();
  await dialog.getByRole("button", { name: "Stash", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(stashes.getByText("both files")).toBeVisible();
  expect(repo.git("status", "--porcelain")).toBe("");

  await stashes.getByText("both files").hover();
  await stashes.getByTitle("Apply (keep stash)").click();
  await expect.poll(() => repo.read("README.md")).toBe("# Changed\n");
  // git restores the untracked files last.
  await expect(() => {
    expect(repo.read("new.txt")).toBe("untracked\n");
  }).toPass({ timeout: 10_000 });
  expect(repo.git("stash", "list")).toContain("both files");

  await stashes.getByText("both files").hover();
  await stashes.getByTitle("Drop (discard)").click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Drop" })
    .click();
  await expect(stashes.getByText("Nothing stashed!")).toBeVisible();
  expect(repo.git("stash", "list")).toBe("");
  await expect(page.getByRole("alertdialog")).toBeHidden();

  repo.git("stash", "push", "-u", "-m", "from a terminal");
  await run(page, "Refresh All");
  await stashes.getByText("from a terminal").hover();
  await stashes.getByTitle("Pop (apply and remove)").click();
  await expect(stashes.getByText("Nothing stashed!")).toBeVisible();
  expect(repo.read("README.md")).toBe("# Changed\n");
});

test("tag: create both kinds, open one and delete it", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  const tags = section(page, "tags");
  const dialog = page.getByRole("dialog");
  const create = async (name: string, message: string) => {
    await page.getByTitle("Create new tag").click();
    await dialog.getByLabel("Tag name").fill(name);
    await dialog.getByLabel(/^Message/).fill(message);
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog).toBeHidden();
    await expect(tags.getByText(name, { exact: true })).toBeVisible();
  };

  await create("v1.0.0", "First release");
  await create("light", "");
  expect(repo.git("cat-file", "-t", "v1.0.0")).toBe("tag");
  expect(repo.git("tag", "-l", "--format=%(contents:subject)", "v1.0.0")).toBe(
    "First release",
  );
  expect(repo.git("cat-file", "-t", "light")).toBe("commit");

  await tags.getByText("v1.0.0", { exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "fix: second commit" }),
  ).toBeVisible();

  await tags.getByText("v1.0.0", { exact: true }).hover();
  await page.getByLabel("Delete tag v1.0.0").click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(tags.getByText("v1.0.0", { exact: true })).toBeHidden();
  expect(repo.git("tag")).toBe("light");
});

test("worktree: create on a new branch, switch to it and come back", async ({
  app,
  page,
  repo,
  tmp,
}) => {
  const path = join(tmp, "side");
  await app.open(repo);
  await page.getByText("Worktrees", { exact: true }).click();
  await page.getByTitle("Create new worktree").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Worktree Name").fill("side");
  await dialog.getByLabel("Directory", { exact: true }).fill(path);
  await dialog.getByLabel("Create new branch").check();
  await dialog.getByLabel("New branch name").fill("feature/side");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toBeHidden();
  expect(repo.git("worktree", "list")).toContain("[feature/side]");
  // The new branch pushes the worktrees down.
  await expect(
    section(page, "branches").getByTitle("feature/side", { exact: true }),
  ).toBeVisible();

  await section(page, "ext:worktrees:worktree-panel")
    .getByText("side", { exact: true })
    .first()
    .hover();
  await page.getByTitle("Switch to this worktree").first().click();
  await expect(page.getByLabel("Branch: feature/side")).toBeVisible();
  await expect(page.getByLabel("Repository: side")).toBeVisible();
});

test("sync: publish a branch without upstream, then fetch and pull", async ({
  app,
  page,
  repo,
  createRepo,
  tmp,
}) => {
  await page.setViewportSize(WIDE);
  const { server, colleague } = withColleague(repo, createRepo, tmp);
  repo.git("checkout", "-q", "-b", "feature/x");
  repo.commit("feat: x", { "x.txt": "x\n" });
  await app.open(repo);

  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(
    page.getByText(/upstream set to origin\/feature\/x/),
  ).toBeVisible();
  expect(server.git("rev-parse", "feature/x")).toBe(
    repo.git("rev-parse", "HEAD"),
  );
  expect(repo.git("rev-parse", "--abbrev-ref", "@{u}")).toBe(
    "origin/feature/x",
  );
  // In sync: nothing to announce.
  await expect(toolbar(page, "arrow-up")).toHaveAccessibleName("Push");

  colleague.git("fetch", "-q");
  colleague.git("checkout", "-q", "feature/x");
  const theirs = colleague.commit("feat: more", { "y.txt": "y\n" });
  colleague.git("push", "-q");
  await toolbar(page, "cloud-download").click();
  await expect(
    page.getByText("Fetched origin: 1 new commit, 1 updated branch"),
  ).toBeVisible();
  expect(repo.git("rev-parse", "origin/feature/x")).toBe(theirs);
  expect(existsSync(join(repo.path, "y.txt"))).toBe(false);

  await page.getByRole("button", { name: "Pull 1", exact: true }).click();
  await expect(page.getByText("Pulled 1 commit into feature/x")).toBeVisible();
  expect(repo.git("rev-parse", "HEAD")).toBe(theirs);

  colleague.git("tag", "v1");
  colleague.git("push", "-q", "origin", "v1");
  await toolbar(page, "cloud-download").click();
  await expect(page.getByText(/tags updated/)).toBeVisible();
  expect(repo.git("tag")).toBe("v1");
});

test("sync: a rejected push succeeds after pulling the other commits", async ({
  app,
  page,
  repo,
  createRepo,
  tmp,
}) => {
  await page.setViewportSize(WIDE);
  const { server, colleague } = withColleague(repo, createRepo, tmp);
  colleague.commit("feat: theirs", { "theirs.txt": "t\n" });
  colleague.git("push", "-q");
  const ours = repo.commit("feat: ours", { "ours.txt": "o\n" });
  await app.open(repo);

  await toolbar(page, "arrow-up").click();
  await expect(page.getByText(/Push rejected/)).toBeVisible();
  expect(server.git("rev-parse", "main")).not.toBe(ours);

  await toolbar(page, "arrow-down").click();
  await expect(page.getByText(/merge staged, review and commit/)).toBeVisible();
  expect(repo.read("theirs.txt")).toBe("t\n");
  await page.getByRole("button", { name: "Commit", exact: true }).click();
  await expect
    .poll(() => repo.git("log", "-1", "--format=%P").split(" "))
    .toHaveLength(2);

  await toolbar(page, "arrow-up").click();
  await expect(page.getByText(/^Pushed main to origin/)).toBeVisible();
  expect(server.git("rev-parse", "main")).toBe(repo.git("rev-parse", "HEAD"));
});

test("sync: uses the remote chosen in the settings", async ({
  app,
  page,
  repo,
  createRepo,
}) => {
  await page.setViewportSize(WIDE);
  const origin = createRepo("origin", { bare: true });
  const work = createRepo("work", { bare: true });
  repo.git("remote", "add", "origin", origin.path);
  repo.git("remote", "add", "work", work.path);
  app.settings.settings = { git: { defaultRemote: "work" } };
  await app.open(repo);
  await toolbar(page, "arrow-up").click();
  await expect(page.getByText(/Pushed main to work/)).toBeVisible();
  expect(work.git("rev-parse", "main")).toBe(repo.git("rev-parse", "main"));
  expect(origin.git("branch")).toBe("");
});

test("history: search a commit, read its details and its diff", async ({
  app,
  page,
  repo,
}) => {
  repo.write("notes.txt", "one\ntwo\n");
  repo.git("add", "-A");
  repo.git("commit", "-m", "docs: needle", "-m", "A body\nin two lines");
  repo.commit("chore: last");
  await app.open(repo);
  await run(page, "Show History");

  await page.getByPlaceholder("Search commits...").fill("needle");
  await expect(page.getByText("chore: last")).toBeHidden();
  await page.getByRole("row", { name: /docs: needle/ }).click();
  await expect(
    page.getByRole("heading", { name: "docs: needle" }),
  ).toBeVisible();
  await expect(page.getByText("in two lines")).toBeVisible();
  await expect(page.getByTitle("Copy full SHA")).toContainText(
    repo.git("rev-parse", "HEAD~1"),
  );
  await page.getByText("notes.txt").first().click();
  await expect(page.locator(".monaco-editor").last()).toContainText("two");
});

test("insights: counts what git counts", async ({ app, page, repo }) => {
  repo.git("branch", "other");
  repo.commit("feat: third");
  await app.open(repo);
  await run(page, "Show Insights Dashboard");
  await expect(page.getByTestId("stat-card-total-commits")).toContainText(
    repo.git("rev-list", "--count", "HEAD"),
  );
  await expect(page.getByTestId("stat-card-active-branches")).toContainText(
    "2",
  );
  await expect(page.getByTestId("stat-card-contributors")).toContainText("1");
});

test("insights: the scale of the chart can be read in the light theme", async ({
  app,
  page,
  repo,
}) => {
  app.settings.theme = "light";
  await app.open(repo);
  await run(page, "Show Insights Dashboard");
  const label = page.getByTestId("commit-activity-chart").locator("text");
  // Latte's subtext0; the dark theme's grey is almost the same as the panel.
  const expected = await page.evaluate(() => {
    const el = document.body.appendChild(document.createElement("i"));
    el.style.color = "var(--catppuccin-color-subtext0)";
    return getComputedStyle(el).color;
  });
  await expect(label.first()).toHaveCSS("fill", expected);
});

test("insights: the chart does not count in half commits", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  await run(page, "Show Insights Dashboard");
  const label = page.getByTestId("commit-activity-chart").locator("text");
  await expect(label.filter({ hasText: "2" }).first()).toBeVisible();
  await expect(label.filter({ hasText: /\.\d/ })).toHaveCount(0);
});

test("changelog: covers the commits since a tag", async ({
  app,
  page,
  repo,
}) => {
  repo.git("tag", "v1.0.0");
  repo.commit("feat(api): add search");
  repo.commit("fix: close the file");
  await app.open(repo);
  await run(page, "Generate Changelog");
  await page.getByLabel("From (tag/commit)").fill("nope");
  await page.getByRole("button", { name: "Generate Changelog" }).last().click();
  await expect(page.getByText(/nope/)).toBeVisible();

  await page.getByLabel("From (tag/commit)").fill("v1.0.0");
  await page.getByLabel("Version (optional)").fill("1.1.0");
  await page.getByRole("button", { name: "Generate Changelog" }).last().click();
  await expect(page.getByText("2 commits")).toBeVisible();
  const markdown = page.locator("pre");
  await expect(markdown).toContainText("1.1.0");
  await expect(markdown).toContainText("add search");
  await expect(markdown).not.toContainText("second commit");
});

async function initGitflow(app: App, page: Page) {
  await page.getByText("Gitflow", { exact: true }).click();
  await page.getByRole("button", { name: "Initialize Gitflow" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Push develop branch to remote").uncheck();
  await dialog.getByRole("button", { name: "Initialize Gitflow" }).click();
  await expect(dialog).toBeHidden();
  expect(app.calls.some((c) => c.cmd === "init_gitflow")).toBe(true);
}

test("gitflow: a release goes to main and develop, with its tag", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  await initGitflow(app, page);
  expect(current(repo)).toBe("develop");
  const dialog = page.getByRole("dialog");

  await page.getByRole("button", { name: "Release", exact: true }).click();
  await dialog.getByLabel("Version").fill("1.0.0");
  await dialog.getByRole("button", { name: "Start" }).click();
  await expect(page.getByLabel("Branch: release/1.0.0")).toBeVisible();
  repo.commit("chore: version", { VERSION: "1.0.0\n" });

  await page.getByRole("button", { name: "Finish Release" }).click();
  await dialog.getByLabel("Tag message (optional)").fill("The first one");
  await dialog.getByRole("button", { name: "Finish" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Branch: develop")).toBeVisible();

  for (const branch of ["main", "develop"])
    expect(repo.git("show", `${branch}:VERSION`)).toBe("1.0.0");
  expect(repo.git("tag", "-l", "--format=%(contents:subject)")).toBe(
    "The first one",
  );
  expect(repo.git("branch", "--list", "release/*")).toBe("");
});

test("gitflow: a feature that conflicts is finished from the UI", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  await initGitflow(app, page);
  repo.git("checkout", "-q", "-b", "feature/x");
  repo.commit("docs: mine", { "README.md": "# Mine\n" });
  repo.git("checkout", "-q", "develop");
  repo.commit("docs: other", { "README.md": "# Other\n" });
  repo.git("checkout", "-q", "feature/x");
  await expect(page.getByLabel("Branch: feature/x")).toBeVisible();

  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Finish Feature" }).click();
  await dialog.getByRole("button", { name: "Finish" }).click();
  await expect(dialog.getByRole("alert")).toContainText("develop");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(current(repo)).toBe("feature/x");

  // What the message says to do
  const branches = section(page, "branches");
  // The row moves when the list is read again: point at it once more then.
  await expect(async () => {
    await branches.getByTitle("develop", { exact: true }).hover();
    await branches
      .getByTitle("Merge into current branch")
      .first()
      .click({ timeout: 1000 });
  }).toPass();
  await dialog.getByRole("button", { name: "Merge" }).click();
  await dialog.getByRole("button", { name: "Open Conflict Resolver" }).click();
  await resolver(page).getByText("README.md").first().click();
  await page.getByRole("button", { name: /ours/i }).first().click();
  await page
    .getByRole("button", { name: "Mark Resolved", exact: true })
    .click();
  await page.getByRole("button", { name: "Commit", exact: true }).click();
  await expect.poll(() => repo.git("status", "--porcelain")).toBe("");

  await page.getByRole("button", { name: "Finish Feature" }).click();
  await dialog.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByLabel("Branch: develop")).toBeVisible();
  expect(repo.read("README.md")).toBe("# Mine\n");
  expect(repo.git("branch", "--list", "feature/x")).toBe("");
});

test("a conventional message survives leaving its form, and is not lost with the repository", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  await run(page, "Open Conventional Commit Composer");
  await page.getByLabel("Description *").fill("work in progress");
  // Escape closes the suggestions, not the form beneath them
  await page.getByLabel(/^Scope/).fill("a");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Description *")).toBeVisible();
  await run(page, "Show Changes");
  await expect(page.getByLabel("Description *")).toBeHidden();

  await run(page, "Close Repository");
  await page.getByRole("button", { name: "Stay" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await run(page, "Open Conventional Commit Composer");
  await expect(page.getByLabel("Description *")).toHaveValue(
    "work in progress",
  );
});

test("every branch scope fits in the sidebar of a small window", async ({
  app,
  page,
  repo,
}) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await app.open(repo);
  const scopes = page.getByRole("radiogroup", { name: "Branch scope" });
  await expect(scopes).toBeVisible();
  expect(await scopes.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
    0,
  );
});

/** Leave `repo` in the middle of a conflicting merge of `theirs`. */
function conflict(
  repo: Repo,
  base: Record<string, string | Buffer>,
  change: { ours: () => void; theirs: () => void },
) {
  for (const [file, content] of Object.entries(base)) repo.write(file, content);
  repo.commit("base");
  repo.git("checkout", "-q", "-b", "theirs");
  change.theirs();
  repo.commit("theirs");
  repo.git("checkout", "-q", "main");
  change.ours();
  repo.commit("ours");
  expect(() => repo.git("merge", "theirs")).toThrow();
}

const bytes = (last: number) => Buffer.from([0x89, 0x50, 0, 0xff, last]);

/** The list of changes stays beside it, with a "Stage" button for the same files. */
const resolver = (page: Page) =>
  page.getByRole("region", { name: "Resolve Conflicts" });

test("conflict: a version of a binary file is taken as it is", async ({
  app,
  page,
  repo,
}) => {
  conflict(
    repo,
    { "logo.bin": bytes(0) },
    {
      ours: () => repo.write("logo.bin", bytes(1)),
      theirs: () => repo.write("logo.bin", bytes(2)),
    },
  );
  await app.open(repo);
  await run(page, "Resolve Merge Conflicts");
  await resolver(page)
    .getByRole("button", { name: /logo\.bin/ })
    .click();
  await page.getByRole("button", { name: "Use the version of theirs" }).click();
  await expect(page.getByText("No merge conflicts detected")).toBeVisible();
  expect(readFileSync(join(repo.path, "logo.bin"))).toEqual(bytes(2));
  expect(repo.git("status", "--porcelain")).toBe("M  logo.bin");
});

for (const [choice, result] of [
  ["Accept Theirs", "D  notes.txt"],
  ["Accept Ours", ""],
] as const) {
  test(`conflict: a file deleted on one side only, ${choice}`, async ({
    app,
    page,
    repo,
  }) => {
    conflict(
      repo,
      { "notes.txt": "one\n" },
      {
        ours: () => repo.write("notes.txt", "two\n"),
        theirs: () => repo.git("rm", "-q", "notes.txt"),
      },
    );
    await app.open(repo);
    await run(page, "Resolve Merge Conflicts");
    await resolver(page)
      .getByRole("button", { name: /notes\.txt/ })
      .click();
    await expect(page.getByText("theirs (deleted)")).toBeVisible();
    await page.getByRole("button", { name: choice }).click();
    await page.getByLabel("Mark file as resolved and stage it").click();
    await expect(page.getByText("No merge conflicts detected")).toBeVisible();
    expect(repo.git("status", "--porcelain")).toBe(result);
    expect(existsSync(join(repo.path, "notes.txt"))).toBe(result === "");
  });
}

test("conflict: a file renamed differently by both sides", async ({
  app,
  page,
  repo,
}) => {
  conflict(
    repo,
    { "old.txt": "same\n" },
    {
      ours: () => repo.git("mv", "old.txt", "ours.txt"),
      theirs: () => repo.git("mv", "old.txt", "theirs.txt"),
    },
  );
  await app.open(repo);
  await run(page, "Resolve Merge Conflicts");
  await resolver(page)
    .getByRole("button", { name: /old\.txt/ })
    .click();
  await page.getByRole("button", { name: "Delete the file" }).click();
  await expect(page.getByText("Conflicts (2)")).toBeVisible();
  expect(repo.git("ls-files", "-u")).not.toContain("old.txt");
  // The names each side chose: keep ours, drop theirs.
  await resolver(page)
    .getByRole("button", { name: /ours\.txt/ })
    .click();
  await page.getByRole("button", { name: "Accept Ours" }).click();
  await page.getByLabel("Mark file as resolved and stage it").click();
  await expect(page.getByText("Conflicts (1)")).toBeVisible();
  await resolver(page)
    .getByRole("button", { name: /theirs\.txt/ })
    .click();
  await page.getByRole("button", { name: "Accept Ours" }).click();
  await page.getByLabel("Mark file as resolved and stage it").click();
  await expect(page.getByText("No merge conflicts detected")).toBeVisible();
  expect(repo.git("ls-files", "*.txt")).toBe("ours.txt");
});

test("recent repositories list the repository, not the folder picked in it", async ({
  app,
  page,
  repo,
}) => {
  await app.launch();
  app.dialogAnswers.push(join(repo.path, "src"));
  await page
    .getByRole("main")
    .getByRole("button", { name: "Open Repository" })
    .click();
  await expect(page.getByLabel("Branch: main")).toBeVisible();
  const recent = () =>
    (
      app.settings["recent-repositories"] as { name: string }[] | undefined
    )?.map((r) => r.name);
  await expect
    .poll(recent)
    .toEqual([repo.git("rev-parse", "--show-toplevel").split("/").pop()]);
});

test("an extension is fetched with the saved credentials", async ({
  app,
  repo,
}) => {
  const seen: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    seen.push(request.headers.authorization);
    response.writeHead(request.headers.authorization ? 404 : 401, {
      "WWW-Authenticate": 'Basic realm="git"',
    });
    response.end();
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  repo.git("config", "--global", "credential.helper", "store");
  await app.launch();
  writeFileSync(
    join(app.home, ".git-credentials"),
    `http://me:secret@${host}\n`,
  );
  await app.backend.call("extension_fetch_manifest", {
    gitUrl: `http://${host}/me/private.git`,
  });
  server.close();
  expect(seen).toContain(`Basic ${btoa("me:secret")}`);
});

test("stash: the palette opens the dialog with the cursor in the message", async ({
  app,
  page,
  repo,
}) => {
  repo.write("new.txt", "x\n");
  await app.open(repo);
  // A field that the palette gives the focus back to when it closes
  await page.getByPlaceholder("Filter files...").focus();
  await run(page, "Save Stash");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByLabel("Message (optional)")).toBeFocused();
});
