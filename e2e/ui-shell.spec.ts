import { expect, test } from "./fixtures";

test("a status refresh does not restart the repository's extensions", async ({
  app,
  repo,
  page,
}) => {
  // Refused on every discovery, with a message each time.
  repo.commit("chore: add an extension", {
    ".flowforge/extensions/old/flowforge.extension.json": JSON.stringify({
      id: "old",
      name: "Old extension",
      version: "1.0.0",
      apiVersion: "0",
      main: "index.js",
    }),
  });
  await app.open(repo);
  await expect(page.getByText(/Old extension.*requires API/)).toHaveCount(1);

  const refreshes = () =>
    app.calls.filter((c) => c.cmd === "get_repository_status").length;
  const before = refreshes();
  repo.git("branch", "elsewhere");
  repo.git("checkout", "-q", "elsewhere");
  await expect(page.getByLabel("Branch: elsewhere")).toBeVisible();
  expect(refreshes()).toBeGreaterThan(before);

  expect(app.calls.filter((c) => c.cmd === "discover_extensions")).toHaveLength(
    1,
  );
  await expect(page.getByText(/Old extension.*requires API/)).toHaveCount(1);
});

test("Open and Clone Repository work while a repository is open", async ({
  app,
  repo,
  createRepo,
  page,
}) => {
  const other = createRepo("other");
  other.commit("feat: other", { "a.txt": "a\n" });
  await app.open(repo);

  await page.keyboard.press("ControlOrMeta+Shift+o");
  const clone = page.getByRole("dialog", { name: "Clone Repository" });
  await expect(clone.getByLabel("Repository URL")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(clone).toBeHidden();

  app.dialogAnswers.push(app.home);
  await page.keyboard.press("ControlOrMeta+o");
  await expect(page.getByText(/is not a Git repository/)).toBeVisible();

  app.dialogAnswers.push(other.path);
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open Repository" }).click();
  await expect(page.getByLabel("Repository: other")).toBeVisible();
});

test("Open Repository works from a blade shown over the welcome page", async ({
  app,
  repo,
  page,
}) => {
  await app.launch();
  await page.keyboard.press("ControlOrMeta+,");
  await expect(page.getByRole("tab", { name: "General" })).toBeVisible();
  app.dialogAnswers.push(repo.path);
  await page.keyboard.press("ControlOrMeta+o");
  await expect(page.getByLabel("Repository: repo")).toBeVisible();
  await expect(page.getByRole("tab", { name: "General" })).toBeHidden();
});
