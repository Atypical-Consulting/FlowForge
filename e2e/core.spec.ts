import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/** See ui-shell.spec.ts: the shortcut key follows the emulated user agent. */
const mod = () =>
  test.info().project.use.userAgent?.includes("Mac") ? "Meta" : "Control";

/** Three messages that stay until they are dismissed. */
async function failToSync(page: Page) {
  for (const key of ["u", "f", "l"]) {
    await page.keyboard.press(`${mod()}+Shift+${key}`);
    await expect(
      page.getByText("is not configured", { exact: false }),
    ).toHaveCount({ u: 1, f: 2, l: 3 }[key] as number);
  }
}

test("messages leave the buttons of dialogs and forms free", async ({
  app,
  repo,
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 600 });
  repo.write("README.md", "# Changed\n");
  repo.git("add", "-A");
  await app.open(repo);
  await failToSync(page);

  // `click` fails when something else is on top of the button.
  await page.keyboard.press(`${mod()}+Shift+o`);
  const clone = page.getByRole("dialog", { name: "Clone Repository" });
  await expect(clone).toBeVisible();
  await clone.getByRole("button", { name: /browse|folder/i }).click();
  await page.keyboard.press("Escape");
  await expect(clone).toBeHidden();

  await page.getByLabel("Conventional Commits").check();
  await page.getByTitle("Open in full-width blade").click();
  await page.getByRole("button", { name: /commit (&|and) push/i }).hover();
});

test("the whole overflow menu can be reached in a low window", async ({
  app,
  repo,
  page,
}) => {
  await page.setViewportSize({ width: 560, height: 300 });
  await app.open(repo);
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });

  // Escape closes the menu, not the blade beneath it.
  await page.keyboard.press("Escape");
  await page.keyboard.press(`${mod()}+,`);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(page.getByRole("tab", { name: "General" })).toBeVisible();
});

test("staging keys do nothing behind a dialog", async ({ app, repo, page }) => {
  repo.write("README.md", "# Changed\n");
  await app.open(repo);
  await page.getByText("README.md").first().click();
  await page.keyboard.press(`${mod()}+Shift+o`);
  await expect(page.getByLabel("Repository URL")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  for (const key of ["s", "u", "Space", "ArrowDown"])
    await page.keyboard.press(key);
  await page.keyboard.press("Escape");
  const staged = app.calls.filter((c) => /^(un)?stage_/.test(c.cmd));
  expect(staged).toEqual([]);
  await page.keyboard.press("Space");
  await expect(page.getByText("Unstage all")).toBeVisible();
});

test("rapid switches end on the last repository, with its own data", async ({
  app,
  repo,
  createRepo,
  page,
}) => {
  const other = createRepo("other");
  other.commit("feat: other", { "other.txt": "a\n" });
  other.git("checkout", "-q", "-b", "only-in-other");
  other.write("other.txt", "changed\n");
  repo.write("README.md", "# Changed\n");
  await app.open(repo);
  await expect(page.getByText("README.md").first()).toBeVisible();

  for (const target of [other, repo, other, repo, other]) {
    app.dialogAnswers.push(target.path);
    await page.keyboard.press(`${mod()}+o`);
  }
  await expect(page.getByLabel("Repository: other")).toBeVisible();
  await expect(page.getByLabel("Branch: only-in-other")).toBeVisible();
  await expect(page.getByText("other.txt").first()).toBeVisible();
  await expect(page.getByText("README.md")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
});

test("a pin made in the switcher shows on the welcome page", async ({
  app,
  repo,
  page,
}) => {
  app.settings["recent-repositories"] = [
    { path: repo.path, name: "repo", lastOpened: 2 },
    { path: "/elsewhere/old", name: "old", lastOpened: 1, isPinned: true },
  ];
  await app.launch();
  await expect(
    page.getByRole("button", { name: "Unpin repository", exact: true }),
  ).toHaveCount(1);
  expect(app.settings["nav-pinned-repos"]).toEqual(["/elsewhere/old"]);
});

test("the header menu keeps the unfinished message when leaving is refused", async ({
  app,
  repo,
  createRepo,
  page,
}) => {
  const other = createRepo("other");
  other.commit("feat: other", { "a.txt": "a\n" });
  repo.write("README.md", "# Changed\n");
  repo.git("add", "-A");
  await app.open(repo);
  await page.getByLabel("Conventional Commits").check();
  await page.getByTitle("Open in full-width blade").click();
  await page.getByRole("main").getByRole("button", { name: /^feat/ }).click();
  await page
    .getByPlaceholder(/description/i)
    .first()
    .fill("add a thing");

  app.dialogAnswers.push(other.path);
  await page.keyboard.press(`${mod()}+o`);
  const ask = page.getByRole("alertdialog", { name: "Unsaved changes" });
  await expect(ask).toBeVisible();
  await expect(page.getByLabel("Repository: repo")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ask).toBeHidden();
  await expect(page.getByPlaceholder(/description/i).first()).toHaveValue(
    "add a thing",
  );
  await expect(page.getByPlaceholder(/description/i).first()).toBeFocused();
});

test("a failed 'Stash and Switch' says why and where the changes are", async ({
  app,
  repo,
  page,
}) => {
  repo.git("branch", "develop");
  repo.write("README.md", "# Changed\n");
  await app.open(repo);
  const stashAndSwitch = async () => {
    await page.getByLabel("Branch: main").click();
    await page.getByRole("option", { name: /develop/ }).click();
    await page.getByRole("button", { name: "Stash and Switch" }).click();
  };

  app.stubs.set("stash_save", () => ({
    err: { type: "OperationFailed", message: "index is locked" },
  }));
  await stashAndSwitch();
  await expect(page.getByText(/not stash.*index is locked/)).toBeVisible();

  app.stubs.delete("stash_save");
  app.stubs.set("checkout_branch", () => ({
    err: { type: "OperationFailed", message: "no" },
  }));
  await stashAndSwitch();
  await expect(page.getByText(/kept in the latest stash/)).toBeVisible();
  expect(repo.git("stash", "list")).toContain("before switching to develop");
});

test("opening a folder of a repository lists the repository once", async ({
  app,
  repo,
  createRepo,
  page,
}) => {
  const other = createRepo("other");
  other.commit("feat: other", { "sub/a.txt": "a\n" });
  const recent = () =>
    ((app.settings["recent-repositories"] ?? []) as { path: string }[]).map(
      (r) => r.path,
    );
  await app.launch();
  await expect(page.getByText("Welcome to FlowForge")).toBeVisible();
  for (const [folder, name] of [
    [`${repo.path}/src`, "repo"],
    [`${other.path}/sub`, "other"],
    [repo.path, "repo"],
  ]) {
    app.dialogAnswers.push(folder);
    await page.keyboard.press(`${mod()}+o`);
    await expect(page.getByLabel(`Repository: ${name}`)).toBeVisible();
    await expect.poll(() => recent()[0]).toMatch(new RegExp(`${name}$`));
  }
  expect(recent()).toEqual([repo.path, other.path]);
});

test("the welcome page can be scrolled in a low window", async ({
  app,
  page,
}) => {
  await page.setViewportSize({ width: 600, height: 400 });
  await app.launch();
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Clone Repository" }).click();
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, 1000);
  await expect(
    main.getByRole("button", { name: "Clone", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(0, -1000);
  await expect(main.getByRole("img", { name: "FlowForge" })).toBeInViewport({
    ratio: 1,
  });
});

test("nothing to click is cut off in a small window", async ({
  app,
  page,
  repo,
}) => {
  // The default window at 200%
  await page.setViewportSize({ width: 600, height: 400 });
  repo.git("branch", "other");
  repo.write("README.md", "# Changed\n");
  repo.git("add", "-A");
  repo.write("README.md", "# Stashed\n");
  repo.git("stash", "push", "-m", "my work");
  await app.open(repo);
  const whole = (name: string) =>
    expect(
      page.getByRole("button", { name, exact: true }).first(),
    ).toBeInViewport({ ratio: 1 });

  await whole("Save new stash");
  await expect(page.getByText("my work")).toBeHidden();
  await page.getByText("Stashes", { exact: true }).click();
  await expect(page.getByText("my work")).toBeVisible();

  await page.getByRole("button", { name: "Clean up" }).click();
  await whole("Delete");
  await whole("Cancel selection");
  await page.getByRole("button", { name: "Cancel selection" }).click();

  await page.getByRole("button", { name: /^Branch: / }).click();
  await expect(page.getByPlaceholder("Filter branches...")).toBeInViewport({
    ratio: 1,
  });
  await page.keyboard.press("Escape");

  await page.keyboard.press(`${mod()}+,`);
  await page.getByRole("tab", { name: "Appearance" }).click();
  await whole("System");
});

test("the header names the repository and the branch at 150%", async ({
  app,
  page,
  repo,
  createRepo,
}) => {
  await page.setViewportSize({ width: 800, height: 533 });
  repo.git("remote", "add", "origin", createRepo("o", { bare: true }).path);
  await app.open(repo);
  const header = page.getByRole("banner");
  await expect(header.getByText("main", { exact: true })).toBeVisible();
  for (const name of ["repo", "main"]) {
    const text = header.getByText(name, { exact: true });
    await expect
      .poll(() => text.evaluate((e) => e.scrollWidth - e.clientWidth))
      .toBeLessThanOrEqual(0);
  }
});

test("undo asks about the operation it will undo", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("the last one", { "a.txt": "a\n" });
  const old = { canUndo: true, description: "Undo commit: an old one" };
  app.stubs.set("get_undo_info", () => ({
    ok: { ...old, targetOid: null, reflogMessage: null },
  }));
  await app.open(repo);
  const undo = page.getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  app.stubs.delete("get_undo_info");
  await undo.click();
  await expect(page.getByRole("alertdialog")).toContainText(
    "Undo commit: the last one",
  );
});
