import { expect, test } from "./fixtures";

const keys = [
  "settings",
  "theme",
  "layout",
  "nav-pinned-repos",
  "nav-recent-branches",
  "recent-repositories",
  "branch-pinned",
  "branch-recent",
  "branch-scope",
  "review-checklist-items",
  "diff-preferences",
  "disabledExtensions",
];

/** What an older version, a hand edit or a truncated write may have left. */
const broken: [string, (repoPath: string) => unknown][] = [
  ["null", () => null],
  ["a text", () => "oops"],
  ["a number", () => 42],
  ["a list of nulls", () => [null, 1, {}]],
  [
    "an object with nothing usable in it",
    (repoPath) => ({
      [repoPath]: 1,
      general: null,
      git: { autoFetchInterval: "soon", defaultRemote: null },
      toolbar: { hiddenActions: null },
      hiddenPanels: null,
      panelSizes: "wide",
      sidebarSections: null,
      feature: "x",
      viewMode: 3,
    }),
  ],
];

for (const [what, value] of broken)
  test(`the app starts and works when the saved preferences are ${what}`, async ({
    app,
    repo,
    page,
  }) => {
    repo.write("README.md", "# Changed\n");
    for (const key of keys) app.settings[key] = value(repo.path);
    await app.open(repo);

    await expect(page.getByLabel("Branch: main")).toBeVisible();
    await page.getByText("README.md").first().click();
    await expect(page.getByText("# Changed").first()).toBeVisible();
    for (const id of ["Changes", "History"])
      await page.getByRole("button", { name: id, exact: true }).click();
    await expect(page.getByText("fix: second commit").first()).toBeVisible();

    const mac = await page.evaluate(() => /Mac/.test(navigator.userAgent));
    await page.keyboard.press(mac ? "Meta+," : "Control+,");
    for (const tab of ["Git", "Integrations", "Review", "Toolbar", "General"])
      await page.getByRole("tab", { name: tab }).click();
    await page
      .getByLabel("Default view")
      .getByRole("button", { name: "History" })
      .click();
    await expect
      .poll(() => (app.settings.settings as never)?.["general"])
      .toEqual({ defaultTab: "history" });
  });

test("without pictures of the authors, gravatar.com is never asked", async ({
  app,
  page,
  repo,
}) => {
  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("gravatar")) asked.push(r.url());
  });
  app.settings.settings = {
    general: { defaultTab: "history" },
    appearance: { authorPictures: false },
  };
  await app.open(repo);
  await expect(page.getByTitle("E2E User", { exact: true }).first()).toHaveText(
    "E",
  );
  expect(asked).toEqual([]);
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: /^Settings/ }).click();
  await page.getByRole("tab", { name: "Appearance" }).click();
  const setting = page.getByLabel("Pictures of the authors");
  await expect(setting).not.toBeChecked();
  await setting.check();
  await page.getByRole("button", { name: "Close blade" }).click();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
});
