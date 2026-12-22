import { chmodSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures";

// Stop the UI's polling before the fixture stops the backend it polls.
test.afterEach(({ page }) => page.close());

test("a commit hook can refuse a commit and says why", async ({
  app,
  page,
  repo,
}) => {
  test.skip(process.platform === "win32", "needs an executable shell script");
  repo.write(
    ".git/hooks/commit-msg",
    "#!/bin/sh\necho no ticket >&2\nexit 1\n",
  );
  chmodSync(join(repo.path, ".git/hooks/commit-msg"), 0o755);
  const before = repo.git("rev-parse", "HEAD");
  repo.write("README.md", "# Changed\n");
  repo.git("add", "-A");
  await app.open(repo);
  const message = page.getByPlaceholder("Commit message...");
  await message.fill("without ticket");
  await page.getByRole("button", { name: "Commit", exact: true }).click();
  await expect(page.getByText(/no ticket/).first()).toBeVisible();
  await expect(message).toHaveValue("without ticket");
  expect(repo.git("rev-parse", "HEAD")).toBe(before);
  app.problems = [];
});

test("a rejected push names what is missing", async ({
  app,
  page,
  repo,
  createRepo,
}) => {
  const remote = createRepo("remote.git", { bare: true });
  repo.git("remote", "add", "origin", remote.path);
  repo.git("push", "-q", "-u", "origin", "main");
  repo.commit("pushed by somebody else");
  repo.git("push", "-q");
  repo.git("reset", "-q", "--hard", "HEAD~1");
  repo.commit("mine");
  // As if the remote had moved since the last fetch.
  repo.git("update-ref", "refs/remotes/origin/main", "HEAD~1");
  await app.open(repo);
  // By the menu bar: the toolbar button may be in the overflow menu.
  await page.getByRole("menuitem", { name: "Repository" }).click();
  await page.getByRole("menuitem", { name: "Push" }).click();
  await expect(
    page.getByText(/origin\/main has commits you do not have/),
  ).toBeVisible();
  expect(remote.git("log", "-1", "--format=%s", "main")).toBe(
    "pushed by somebody else",
  );
  app.problems = [];
});
