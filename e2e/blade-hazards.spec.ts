import { type App, expect, type Repo, test } from "./fixtures";

const mod = () =>
  test.info().project.use.userAgent?.includes("Mac") ? "Meta" : "Control";

test.afterEach(({ page }) => page.close());

async function run({ page }: App, command: string) {
  await page.keyboard.press(`${mod()}+k`);
  await page.getByLabel("Search commands").fill(command);
  await page
    .getByLabel("Commands", { exact: true })
    .getByText(command, { exact: true })
    .click();
}

/** A pull request being written, its title changed by hand. */
async function writePullRequest(app: App, repo: Repo) {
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
  app.stubs.set("github_get_branch_info_for_pr", () => ({
    ok: {
      currentBranch: "main",
      suggestedTitle: "Suggested",
      defaultBase: "main",
      commitMessages: [],
    },
  }));
  await app.open(repo);
  await run(app, "Create Pull Request");
  const title = app.page.getByLabel("Title");
  await expect(title).toHaveValue("Suggested");
  await title.fill("Typed by hand");
  return title;
}

test("a pull request being written survives two blades opened on it", async ({
  app,
  page,
  repo,
}) => {
  repo.git("tag", "v1");
  await page.setViewportSize({ width: 1700, height: 900 });
  const title = await writePullRequest(app, repo);
  await page.getByText("Tags", { exact: true }).click();
  await page.getByText("v1", { exact: true }).click();
  await page
    .getByRole("region", { name: /^Commit / })
    .getByText("util.ts")
    .click();
  await expect(page.getByRole("region", { name: "util.ts" })).toBeVisible();

  await page
    .getByRole("button", { name: /^Return to Create Pull Request/ })
    .click();
  await expect(title).toHaveValue("Typed by hand");
  // And it is still known to be unsaved.
  await page.getByRole("button", { name: "Close blade" }).last().click();
  await expect(page.getByRole("dialog")).toContainText("Unsaved Changes");
  await page.getByRole("button", { name: "Stay" }).click();
  await expect(title).toHaveValue("Typed by hand");
});

test("a pull request being written survives a branch change", async ({
  app,
  page,
  repo,
}) => {
  const title = await writePullRequest(app, repo);
  repo.git("checkout", "-q", "-b", "other");
  await expect(page.getByLabel("Branch: other")).toBeVisible();
  await expect
    .poll(
      () =>
        app.calls.filter((c) => c.cmd === "github_get_branch_info_for_pr")
          .length,
    )
    .toBe(2);
  await expect(title).toBeEnabled();
  await expect(title).toHaveValue("Typed by hand");
});

const sidebar = "Create new branch";

test("the sidebar is back once the expanded blade is closed", async ({
  app,
  page,
  repo,
}) => {
  repo.write("README.md", "# Changed\n");
  await app.open(repo);
  await run(app, "Settings");
  await page.getByRole("button", { name: "Expand blade" }).click();
  await expect(page.getByTitle(sidebar)).not.toBeInViewport();
  await page.getByRole("button", { name: "Close blade" }).click();
  await expect(page.getByTitle(sidebar)).toBeInViewport();
});

test("another repository does not open expanded", async ({
  app,
  page,
  repo,
  createRepo,
}) => {
  const other = createRepo("other");
  other.commit("first", { "a.txt": "a\n" });
  await app.open(repo);
  await run(app, "Settings");
  await page.getByRole("button", { name: "Expand blade" }).click();
  await expect(page.getByTitle(sidebar)).not.toBeInViewport();
  app.dialogAnswers.push(other.path);
  await page.keyboard.press(`${mod()}+o`);
  await expect(page.getByLabel("Repository: other")).toBeVisible();
  await expect(page.getByTitle(sidebar)).toBeInViewport();
});

test("the sidebar shortcut brings it back while a blade is expanded", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  await run(app, "Settings");
  await page.getByRole("button", { name: "Expand blade" }).click();
  await expect(page.getByTitle(sidebar)).not.toBeInViewport();
  await page.keyboard.press(`${mod()}+\\`);
  await expect(page.getByTitle(sidebar)).toBeInViewport();
});

test("a resize interrupted by closing the blade is forgotten", async ({
  app,
  page,
  repo,
}) => {
  await page.setViewportSize({ width: 1700, height: 900 });
  await app.open(repo);
  await page.keyboard.press(`${mod()}+2`);
  const open = () => page.getByText("fix: second commit").first().click();
  const resizer = page.getByRole("separator", { name: "Resize History" });
  await open();
  const before = await resizer.getAttribute("aria-valuenow");
  const box = await resizer.boundingBox();
  if (!box) throw new Error("no resizer");
  await page.mouse.move(box.x + 1, 400);
  await page.mouse.down();
  await page.mouse.move(box.x - 100, 400, { steps: 3 });
  await expect(resizer).not.toHaveAttribute("aria-valuenow", before ?? "");
  await page.keyboard.press("Escape");
  await expect(resizer).toHaveCount(0);
  await page.mouse.up();
  await open();
  await expect(resizer).toHaveAttribute("aria-valuenow", before ?? "");
});
