import { expect, test } from "./fixtures";

/**
 * The app reads the platform from the user agent, which is Windows in the
 * chromium project whatever the host: "ControlOrMeta" follows the host.
 */
const mod = () =>
  test.info().project.use.userAgent?.includes("Mac") ? "Meta" : "Control";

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

  await page.keyboard.press(`${mod()}+Shift+o`);
  const clone = page.getByRole("dialog", { name: "Clone Repository" });
  await expect(clone.getByLabel("Repository URL")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(clone).toBeHidden();

  app.dialogAnswers.push(app.home);
  await page.keyboard.press(`${mod()}+o`);
  await expect(
    page.getByRole("button", { name: "Initialize Repository" }),
  ).toBeVisible();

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
  await page.keyboard.press(`${mod()}+,`);
  await expect(page.getByRole("tab", { name: "General" })).toBeVisible();
  app.dialogAnswers.push(repo.path);
  await page.keyboard.press(`${mod()}+o`);
  await expect(page.getByLabel("Repository: repo")).toBeVisible();
  await expect(page.getByRole("tab", { name: "General" })).toBeHidden();
});

test("the layout survives a restart, a drag and focus mode", async ({
  app,
  repo,
  page,
}) => {
  const sidebar = page.locator("[data-panel]#sidebar");
  const width = async () =>
    Math.round((await sidebar.boundingBox())?.width ?? 0);
  const layout = async (name: string) => {
    await page.keyboard.press(`${mod()}+k`);
    await page.getByPlaceholder(/command/i).fill(`Layout: ${name}`);
    await page.keyboard.press("Enter");
  };
  await app.open(repo);

  await layout("Compose");
  await expect.poll(width).toBeGreaterThan(340);
  const compose = await width();
  await page.reload();
  await expect.poll(width).toBe(compose);

  // Drag the sidebar shut, then bring it back.
  const handle = page.getByRole("separator").first();
  const box = await handle.boundingBox();
  if (!box) throw new Error("no resize handle");
  await page.mouse.move(box.x + 2, 400);
  await page.mouse.down();
  await page.mouse.move(100, 400, { steps: 5 });
  await page.mouse.move(2, 400, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBe(0);
  await page.keyboard.press(`${mod()}+\\`);
  await expect.poll(width).toBe(compose);

  await layout("Focus");
  await expect.poll(width).toBe(0);
  await page.reload();
  await expect(page.getByLabel("Repository: repo")).toBeVisible();
  await expect.poll(width).toBe(0);
});

test("the header stays on one row in a narrow window", async ({
  app,
  createRepo,
  page,
}) => {
  const long = createRepo(`a-repository-with-${"a-long-name-".repeat(4)}`);
  long.commit("feat: first", { "a.txt": "a\n" });
  long.git("checkout", "-q", "-b", `feature/${"very-long-name-".repeat(8)}`);
  await app.open(long);
  const header = page.getByRole("banner");
  for (const width of [1200, 900, 800, 560]) {
    await page.setViewportSize({ width, height: 600 });
    // One row, with everything in it.
    expect((await header.boundingBox())?.height).toBeLessThanOrEqual(57);
    for (const target of [
      page.getByRole("button", { name: "Changes" }).first(),
      page.getByRole("button", { name: "History" }),
      page.getByLabel(/^Repository: /),
      page.getByLabel(/^Branch: /),
      width > 560
        ? page.getByRole("button", { name: "Command Palette" })
        : page.getByRole("button", { name: "More actions" }),
    ])
      await expect(target).toBeInViewport({ ratio: 1 });
  }
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });
});

test("names are not cut while the header has room", async ({
  app,
  createRepo,
  page,
}) => {
  const repo = createRepo("atypical-invoicing-platform-backend");
  repo.commit("feat: first", { "a.txt": "a\n" });
  const branch = "feature/invoice-export-templates";
  repo.git("checkout", "-q", "-b", branch);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await app.open(repo);
  for (const name of ["atypical-invoicing-platform-backend", branch]) {
    const text = page.getByRole("banner").getByText(name, { exact: true });
    await expect(text).toBeVisible();
    expect(
      await text.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
  await expect(page.getByRole("button", { name: "More actions" })).toHaveCount(
    0,
  );
});

test("switching repository keeps the branch that is checked out there", async ({
  app,
  repo,
  createRepo,
  page,
}) => {
  const other = createRepo("other");
  other.commit("feat: other", { "a.txt": "a\n" });
  await app.open(repo);

  app.dialogAnswers.push(other.path);
  await page.keyboard.press(`${mod()}+o`);
  await expect(page.getByLabel("Repository: other")).toBeVisible();

  // Another branch was checked out in the meantime, outside the app.
  repo.git("checkout", "-q", "-b", "side");
  app.dialogAnswers.push(repo.path);
  await page.keyboard.press(`${mod()}+o`);
  await expect(page.getByText("Switched to repo")).toBeVisible();
  await expect(page.getByLabel("Branch: side")).toBeVisible();
  expect(repo.git("branch", "--show-current").trim()).toBe("side");
});

test("navigation survives closing a repository with a commit message in progress", async ({
  app,
  repo,
  page,
}) => {
  await app.open(repo);
  await page.keyboard.press(`${mod()}+k`);
  await page.getByPlaceholder(/command/i).fill("Conventional Commit");
  await page.keyboard.press("Enter");
  await page
    .getByPlaceholder(/description/i)
    .first()
    .fill("work in progress");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Close Repository" }).click();
  await page.getByRole("button", { name: "Discard and leave" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(page.getByText("Welcome to FlowForge")).toBeVisible();
  await page.keyboard.press(`${mod()}+,`);
  await expect(page.getByRole("tab", { name: "General" })).toBeVisible();
});

test("a repository opens in the default view, every time", async ({
  app,
  repo,
  createRepo,
  page,
}) => {
  const other = createRepo("other");
  other.commit("feat: other", { "a.txt": "a\n" });
  app.settings.settings = { general: { defaultTab: "history" } };
  const history = page.getByRole("grid", { name: "Commits" });

  await app.open(repo);
  await expect(history).toBeVisible();

  app.dialogAnswers.push(other.path);
  await page.keyboard.press(`${mod()}+1`);
  await expect(history).toBeHidden();
  await page.keyboard.press(`${mod()}+o`);
  await expect(page.getByLabel("Repository: other")).toBeVisible();
  await expect(history).toBeVisible();
});

test("the header names the local branch, whatever the name of the remote", async ({
  app,
  repo,
  createRepo,
  page,
}) => {
  const remote = createRepo("remote.git", { bare: true });
  repo.git("push", "-q", remote.path, "main:topic");
  repo.git("remote", "add", "team/fork", remote.path);
  repo.git("fetch", "-q", "team/fork");
  await app.open(repo);
  await page.getByLabel("Branch: main").click();
  await page.getByRole("switch", { name: "Toggle remote branches" }).click();
  await page.getByRole("option", { name: /topic/ }).click();
  await expect(
    page.getByText("Switched to topic", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Branch: topic")).toBeVisible();
});

test("a tooltip at the edge of the window does not make it scroll sideways", async ({
  app,
  repo,
  page,
}) => {
  await app.open(repo);
  await page.getByLabel("Sign in to GitHub").hover();
  await expect(page.getByText("Sign in to GitHub")).toBeVisible();
  await page.mouse.move(300, 400);
  await expect(page.getByText("Sign in to GitHub")).toBeHidden();
  const root = page.locator("html");
  expect(await root.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
});
