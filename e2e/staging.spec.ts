import { expect, test } from "./fixtures";

test("leaves the diff views without an editor error", async ({
  app,
  page,
  repo,
}) => {
  repo.write("README.md", "# Demo\nmore\n");
  repo.write("new.txt", "new\n");
  await app.open(repo);
  await page.getByText("README.md").first().click();
  await expect(page.locator(".view-line").first()).toBeVisible();
  // To the single-sided editor of an added file and back.
  await page.getByText("new.txt").first().click();
  await expect(page.locator(".monaco-diff-editor")).toHaveCount(0);
  await page.getByText("README.md").first().click();
  await expect(page.locator(".monaco-diff-editor").first()).toBeVisible();

  await page.getByRole("button", { name: "Expand diff to full view" }).click();
  await expect(page.getByText("Stage Hunk")).toBeVisible();
  await page.getByText("Topology", { exact: true }).click();
  await expect(page.locator(".monaco-diff-editor")).toHaveCount(0);
  // `app` fails the test if anything was logged as an error.
});

test("shows a change of indentation", async ({ app, page, repo }) => {
  repo.write("src/app.ts", "  export const a = 1;\nexport const b = 2;\n");
  await app.open(repo);
  await page.getByText("app.ts").first().click();
  await expect(page.locator(".line-insert").first()).toBeVisible();
});
