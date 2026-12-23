import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures";

test("popping a conflicting stash keeps it and names the file", async ({
  app,
  page,
  repo,
}) => {
  repo.write("README.md", "# Stashed\n");
  repo.git("stash", "push", "-m", "my work");
  repo.commit("docs: other", { "README.md": "# Other\n" });
  await app.open(repo);

  await page.getByText("Stashes", { exact: true }).click();
  await page.getByText("my work").hover();
  await page.getByTitle("Pop (apply and remove)").click();

  await expect(page.getByText(/Resolve README\.md; the stash/)).toBeVisible();
  await expect(page.getByText("my work")).toBeVisible();
  expect(repo.git("stash", "list")).toContain("my work");
});

test("creates a worktree in a picked folder, then deletes it", async ({
  app,
  page,
  repo,
  tmp,
}) => {
  const folder = join(tmp, "picked");
  mkdirSync(folder);
  await app.open(repo);

  await page.getByText("Worktrees", { exact: true }).click();
  await page.getByTitle("Create new worktree").click();
  const dialog = page.getByRole("dialog");
  app.dialogAnswers.push(folder);
  await dialog
    .getByRole("button")
    .filter({ has: page.locator("svg.lucide-folder") })
    .click();
  await expect(dialog.getByLabel("Worktree Name")).toHaveValue("picked");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toBeHidden();
  expect(repo.git("worktree", "list")).toContain("[picked]");

  // Its branch too: that row moves the buttons below it.
  await expect(page.getByText("picked", { exact: true })).toHaveCount(3);
  await page.getByText("picked").first().hover();
  await page.getByTitle("Delete worktree").click();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(dialog).toBeHidden();
  expect(existsSync(folder)).toBe(false);
});

test("a pull with conflicts keeps uncommitted work", async ({
  app,
  page,
  repo,
  createRepo,
  tmp,
}) => {
  const server = createRepo("server", { bare: true });
  repo.git("remote", "add", "origin", server.path);
  repo.git("push", "-qu", "origin", "main");
  repo.git("clone", "-q", server.path, join(tmp, "colleague"));
  const colleague = createRepo("colleague");
  colleague.commit("docs: theirs", { "README.md": "# Theirs\n" });
  colleague.git("push", "-q");
  repo.commit("docs: ours", { "README.md": "# Ours\n" });
  repo.write("src/util.ts", "unsaved\n");
  await app.open(repo);

  await page
    .getByRole("button")
    .filter({ has: page.locator("svg.lucide-arrow-down") })
    .click();

  await expect(page.getByText(/conflict/i).first()).toBeVisible();
  expect(repo.read("src/util.ts")).toBe("unsaved\n");
  expect(repo.read("README.md")).toBe("# Ours\n");
});

test("thousands of tags do not weigh on the window", async ({
  app,
  page,
  repo,
}) => {
  const oid = repo.git("rev-parse", "HEAD");
  app.stubs.set("list_tags", () => ({
    ok: Array.from({ length: 5000 }, (_, i) => ({
      name: `v${i}`,
      oid,
      targetOid: oid,
      message: i % 2 ? `Release ${i}` : null,
      tagger: null,
      isAnnotated: i % 2 === 1,
      createdAtMs: 0,
    })),
  }));
  await app.open(repo);
  const tags = page.locator('[data-section-id="tags"]');
  await expect(tags.getByTestId("sidebar-section-count")).toHaveText("5000");
  await tags.getByText("Tags", { exact: true }).click();
  await expect(tags.getByText("v0", { exact: true })).toBeVisible();
  expect(await tags.locator("*").count()).toBeLessThan(5000);
  // The last one is where it would be with all of them drawn
  await tags.evaluate((el) => {
    const scroller = el.parentElement as HTMLElement;
    scroller.scrollTop = scroller.scrollHeight;
  });
  await expect(tags.getByText("v4999", { exact: true })).toBeAttached();
});

test("the reason of a failed pop stays when the lists are refreshed", async ({
  app,
  page,
  repo,
  createRepo,
}) => {
  repo.write("README.md", "# Stashed\n");
  repo.git("stash", "push", "-m", "my work");
  repo.commit("docs: other", { "README.md": "# Other\n" });
  await app.open(repo);
  await page.getByText("Stashes", { exact: true }).click();
  await page.getByText("my work").hover();
  await page.getByTitle("Pop (apply and remove)").click();
  const reason = page.getByText(/Resolve README\.md; the stash/);
  await expect(reason).toBeVisible();

  // Made elsewhere: every list is read again, the stashes among them
  const readings = () => app.calls.filter((c) => c.cmd === "list_stashes");
  const before = readings().length;
  repo.git("tag", "elsewhere");
  await expect.poll(() => readings().length).toBeGreaterThan(before);
  await page.getByText("Tags", { exact: true }).click();
  await expect(page.getByText("elsewhere")).toBeVisible();
  await expect(reason).toBeVisible();

  // It belongs to this repository
  const other = createRepo("other");
  other.commit("first", { "a.txt": "a" });
  app.dialogAnswers.push(other.path);
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open Repository" }).click();
  await expect(page.getByLabel("Repository: other")).toBeVisible();
  await expect(reason).toHaveCount(0);
});
