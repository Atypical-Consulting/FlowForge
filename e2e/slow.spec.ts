import { type App, expect, test } from "./fixtures";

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
