import { expect, test } from "./fixtures";

for (const view of ["Tree view", "Flat list"])
  test(`mounts only the rows in view of a long list (${view})`, async ({
    app,
    page,
    repo,
  }) => {
    const name = (i: number) => `f${String(i).padStart(3, "0")}.txt`;
    for (let i = 0; i < 600; i++) repo.write(`many/${name(i)}`, "x\n");
    await app.open(repo);
    await page.getByTitle(view).click();
    const rows = page.getByRole("button", { name: /^Stage many\/f/ });
    await expect(page.getByText(name(0)).first()).toBeVisible();
    expect(await rows.count()).toBeLessThan(200);

    // Scrolling mounts the rows that come into view.
    await page.getByText(name(0)).first().hover();
    await expect(async () => {
      await page.mouse.wheel(0, 5000);
      await expect(page.getByText(name(599)).first()).toBeInViewport({
        timeout: 200,
      });
    }).toPass();
  });

const many = () =>
  Object.fromEntries(
    Array.from({ length: 600 }, (_, i) => [
      `many/f${String(i).padStart(3, "0")}.txt`,
      "x\n",
    ]),
  );

test("mounts only the rows in view of a large folder, up to the last one", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("many", many());
  await app.open(repo);
  await page.getByRole("menuitem", { name: "Repository" }).click();
  await page.getByRole("menuitem", { name: "Browse Files" }).click();
  await page.getByRole("option", { name: "many/" }).click();
  await expect(page.getByRole("option", { name: "f000.txt" })).toBeFocused();
  expect(await page.getByRole("option").count()).toBeLessThan(200);

  await page.keyboard.press("End");
  const last = page.getByRole("option", { name: "f599.txt" });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
});

for (const view of ["Tree view", "Flat list"])
  test(`mounts only the files in view of a large commit (${view})`, async ({
    app,
    page,
    repo,
  }) => {
    repo.commit("many files", many());
    await app.open(repo);
    await page.getByRole("button", { name: "History" }).click();
    await page.getByText("many files").first().click();
    await page.getByTitle(view).last().click();
    const files = page.getByTitle(/^many\/f/);
    await expect(files.first()).toBeVisible();
    expect(await files.count()).toBeLessThan(200);

    // The keyboard goes past the rows that were mounted at first.
    await page.getByRole("button", { name: /f040\.txt/ }).focus();
    const tab =
      test.info().project.name === "webkit" && process.platform === "darwin"
        ? "Alt+Tab"
        : "Tab";
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press(tab);
      await expect(
        page.getByRole("button", { name: `f0${41 + i}.txt` }),
      ).toBeFocused();
    }
  });

test("opens a long list of files at the root and of branches at once", async ({
  app,
  page,
  repo,
}) => {
  const names = Array.from({ length: 600 }, (_, i) => `n${i + 100}`);
  for (const name of names) repo.write(`${name}.txt`, "x\n");
  const head = repo.git("rev-parse", "HEAD");
  repo.write(
    ".git/packed-refs",
    names.map((name) => `${head} refs/heads/${name}\n`).join(""),
  );
  await app.open(repo);

  await page.getByTitle("Tree view").click();
  const files = page.getByRole("button", { name: /^Stage n\d+\.txt/ });
  await expect(files.first()).toBeVisible();
  expect(await files.count()).toBeLessThan(200);

  await page.getByLabel("Branch: main").click();
  const options = page.getByRole("option", { name: /^n\d/ });
  await expect(options.first()).toBeVisible();
  expect(await options.count()).toBeLessThan(200);
  expect(
    await options.first().evaluate((e) => (e as HTMLElement).offsetHeight),
  ).toBe(36);

  // The arrow keys go past the rows that were mounted at first.
  for (let i = 0; i < 120; i++) await page.keyboard.press("ArrowDown");
  const current = page.getByRole("option", { selected: true });
  await expect(current).toHaveText(/^n21[78]/);
  await expect(current).toBeInViewport();
});
