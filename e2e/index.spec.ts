import { expect, test } from "./fixtures";

// Silence the page before the fixture stops the backend: a refresh still being
// sent then fails the test with EPIPE.
test.afterEach(async ({ page }, info) => {
  if (info.status === "passed") await page.goto("about:blank");
});

test("amends the last commit", async ({ app, page, repo }) => {
  await app.open(repo);
  repo.write("README.md", "# Demo\nmore\n");
  repo.git("add", "README.md");
  await expect(page.getByText("README.md").first()).toBeVisible();
  await page.getByLabel("Amend last commit").click();
  const message = page.getByRole("textbox").first();
  await expect(message).toHaveValue(/fix: second commit/);
  await message.fill("fix: amended commit");
  await page.getByRole("button", { name: /^amend/i }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Amend" })
    .click();
  await expect
    .poll(() => repo.git("log", "--format=%s"))
    .toBe("fix: amended commit\nfeat: first commit");
  expect(repo.git("status", "--porcelain")).toBe("");
});

test("stages a bracketed file and nothing else", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("chore: routes", { "[id].tsx": "a\n", "i.tsx": "a\n" });
  repo.write("[id].tsx", "changed\n");
  repo.write("i.tsx", "changed\n");
  await app.open(repo);
  await page.getByText("[id].tsx").first().hover();
  await page
    .getByText("[id].tsx")
    .first()
    .locator("xpath=ancestor::div[contains(@class,'group')][1]")
    .getByTitle("Stage")
    .click();
  await expect
    .poll(() => repo.git("status", "--porcelain"))
    .toBe("M  [id].tsx\n M i.tsx");
  // Known Monaco noise when the previewed file moves to the other section.
  app.problems = app.problems.filter(
    (p) => !p.includes("TextModel got disposed"),
  );
});
