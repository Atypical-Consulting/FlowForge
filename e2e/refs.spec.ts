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
