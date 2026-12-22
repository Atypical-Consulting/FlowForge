import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, type Repo, test } from "./fixtures";

/** What the keyboard alone can do, and where it is left afterwards. */

/** See `ui-shell.spec.ts`: the app follows the emulated platform. */
const mod = () =>
  test.info().project.use.userAgent?.includes("Mac") ? "Meta" : "Control";

const LINES = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);

/** A file changed on lines 3, 20 and 38, i.e. in three hunks. */
async function openThreeHunks(
  { app, page }: { app: { open(repo: Repo): Promise<void> }; page: Page },
  repo: Repo,
) {
  repo.commit("base", { "f.txt": `${LINES.join("\n")}\n` });
  const now = LINES.map((l, i) => ([2, 19, 37].includes(i) ? `${l} new` : l));
  repo.write("f.txt", `${now.join("\n")}\n`);
  await app.open(repo);
  await expect(page.getByText("Stage hunk")).toHaveCount(3);
}

const staged = (repo: Repo) =>
  repo
    .git("diff", "--cached", "-U0")
    .split("\n")
    .filter((l) => /^[+-]line/.test(l));

test("a screen reader reaches the buttons above the hunks", async ({
  app,
  page,
  repo,
}) => {
  await openThreeHunks({ app, page }, repo);
  await expect(page.getByRole("button", { name: /^Stage hunk/ })).toHaveCount(
    3,
  );
});

test("staging a hunk leaves the keyboard on the next one", async ({
  app,
  page,
  repo,
}) => {
  await openThreeHunks({ app, page }, repo);
  await page
    .getByRole("button", { name: /^Stage hunk/ })
    .first()
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Stage hunk")).toHaveCount(2);
  const next = page.getByRole("button", { name: /^Stage hunk/ }).first();
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Stage hunk")).toHaveCount(1);
  await expect
    .poll(() => staged(repo))
    .toEqual(["-line 3", "+line 3 new", "-line 20", "+line 20 new"]);
});

test("Space ticks a line, which the shortcut stages", async ({
  app,
  page,
  repo,
}) => {
  await openThreeHunks({ app, page }, repo);
  await page.locator(".modified .view-line", { hasText: "line 3 new" }).click();
  await page.keyboard.press("Space");
  await expect(page.getByText("Stage 1 line")).toBeVisible();
  await page.keyboard.press(`${mod()}+Shift+s`);
  await expect.poll(() => staged(repo)).toEqual(["+line 3 new"]);
});

test("a resolved conflict leaves the keyboard in its view", async ({
  app,
  page,
  repo,
}) => {
  repo.git("checkout", "-q", "-b", "theirs");
  repo.commit("docs: theirs", { "README.md": "# Theirs\n" });
  repo.git("checkout", "-q", "main");
  repo.commit("docs: ours", { "README.md": "# Ours\n" });
  expect(() => repo.git("merge", "theirs")).toThrow();
  await app.open(repo);
  await page.getByText("README.md").first().click();
  await page
    .getByRole("button", { name: /resolve/i })
    .first()
    .click();
  await page.getByRole("button", { name: /^Accept Theirs/ }).click();
  // Tab indents in the editor, which says how to get out of it.
  const editor = page.getByRole("textbox", { name: /^Result/ });
  await editor.focus();
  await page.keyboard.press("Tab");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Control+z");
  const [keys] =
    /Ctrl\+[\w+]+/.exec((await editor.getAttribute("aria-label")) ?? "") ?? [];
  await page.keyboard.press((keys ?? "").replace("Ctrl", "Control"));
  await page.keyboard.press("Tab");
  await expect(editor).not.toBeFocused();
  await page.getByLabel("Mark file as resolved and stage it").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("No merge conflicts detected")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Resolve Conflicts" }),
  ).toBeFocused();
});

test("a push is started, then cancelled, from the keyboard", async ({
  app,
  page,
  repo,
  createRepo,
}) => {
  const server = createRepo("server", { bare: true });
  repo.git("remote", "add", "origin", server.path);
  repo.git("push", "-qu", "origin", "main");
  repo.commit("ahead");
  const hook = join(repo.path, ".git/hooks/pre-push");
  writeFileSync(hook, "#!/bin/sh\nexec sleep 20\n");
  chmodSync(hook, 0o755);
  await app.open(repo);
  const push = page.getByRole("button", { name: "Push 1" });
  await push.focus();
  await page.keyboard.press("Enter");
  const cancel = page.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeVisible();
  await expect(push).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Cancelled the push").first()).toBeVisible();
  await expect(cancel).toBeHidden();
  await expect(
    page.getByRole("toolbar").getByRole("button", { name: "Fetch" }),
  ).toBeFocused();
});

test("a narrow window tells that a push is running, and can cancel it", async ({
  app,
  page,
  repo,
  createRepo,
}) => {
  const server = createRepo("server", { bare: true });
  repo.git("remote", "add", "origin", server.path);
  repo.git("push", "-qu", "origin", "main");
  repo.commit("ahead");
  const hook = join(repo.path, ".git/hooks/pre-push");
  writeFileSync(hook, "#!/bin/sh\nexec sleep 20\n");
  chmodSync(hook, 0o755);
  await page.setViewportSize({ width: 560, height: 600 });
  await app.open(repo);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Push 1" }).click();
  const more = page.getByRole("button", { name: "More actions (Push" });
  await expect(more).toBeVisible();
  await more.click();
  await page.getByRole("menuitem", { name: "Cancel" }).click();
  await expect(page.getByText("Cancelled the push").first()).toBeVisible();
  await expect(more).toHaveCount(0);
});

test("a dialog opened from the command palette gives the focus back", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  await page.getByRole("button", { name: "Command Palette" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Search commands")).toBeFocused();
  await page.keyboard.type("Create Worktree");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Worktree Name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Command Palette" }),
  ).toBeFocused();
});

test("a dialog takes every letter of a text typed at once", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  await page.getByRole("button", { name: "Create new worktree" }).click();
  const name = page.getByLabel("Worktree Name");
  await expect(name).toBeFocused();
  // As a text expander does
  const text = "abcdefghij".repeat(15);
  await page.keyboard.type(text);
  await expect(name).toHaveValue(text);
});
